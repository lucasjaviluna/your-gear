import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runDeveloperCommand} from '../src/developer/commands.ts';
import {diagnose} from '../src/developer/doctor.ts';
import {readConfiguration,readSettings,resolveRoleProviderRestriction} from '../src/config.ts';
import {readAuthPreference} from '../src/configuration/authentication.ts';
import {settingsFields,sections,fieldValue,settingsArgs,createSettingsEditor} from '../src/tui/settings-center.ts';
import type {ModelCatalog,BasicModel} from '../src/model-selection.ts';
import {TuiSession,parseLaunch} from '../src/tui/session.ts';
import {binary} from '../src/presentation.ts';

function fixture(t:{after:(fn:()=>void)=>void}){
  const root=mkdtempSync(join(tmpdir(),'gear-model-settings-')),cwd=join(root,'project'),agentDir=join(root,'user');
  mkdirSync(cwd);mkdirSync(agentDir);mkdirSync(join(cwd,'.your-gear'));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const signal=new AbortController().signal;
  const env:NodeJS.ProcessEnv={};
  return {cwd,agentDir,env,signal,interactive:true,nodeVersion:'22.19.0',approve:async()=>true,ask:async()=>assert.fail('no prompt')};
}
const field=(name:string,id:string)=>settingsFields(sections.findIndex(s=>s.label===name)).find(f=>f.id===id)!;
test('role provider is an approved restriction, never a second provider; inherit keeps models',async t=>{
  const p=fixture(t),path=join(p.agentDir,'config.json'),project=join(p.cwd,'.your-gear','config.json');
  writeFileSync(path,'{"provider":"openai","agents":{"planner":{"model":"plan"},"executor":{"model":"execute"}}}');
  await assert.rejects(runDeveloperCommand(['config','role-provider','planner','anthropic'],p),/restricción/);
  const rejected=await runDeveloperCommand(['config','role-provider','planner','openai'],{...p,approve:async()=>false});
  assert.equal(rejected.exitCode,1);
  assert.equal(JSON.parse(readFileSync(path,'utf8')).agents.planner.provider,undefined);
  await runDeveloperCommand(['config','role-provider','planner','openai'],p);
  writeFileSync(project,'{"agents":{"planner":{"provider":"anthropic"}}}');
  const report=await diagnose(p,p.signal);
  assert.deepEqual(fieldValue(field('Modelos','provider.planner'),report),{value:'anthropic',source:'project-role',stored:'openai',override:true});
  const planner=report.settings!.roles.find(r=>r.role==='planner')!;
  assert.equal(planner.status,'error');assert.equal(planner.provider,'openai');assert.equal(planner.model,'plan');
  assert.throws(()=>readConfiguration(['plan'],p.env,readSettings(p.cwd,p.agentDir),'planner'),/no se reutilizan/);
  await runDeveloperCommand(['config','role-provider','planner','--inherit'],p);
  await runDeveloperCommand(['config','provider','--inherit'],p);
  assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),{agents:{planner:{model:'plan'},executor:{model:'execute'}}});
  assert.equal(JSON.parse(readFileSync(project,'utf8')).agents.planner.provider,'anthropic');
  assert.equal(resolveRoleProviderRestriction('planner',{}, {agents:{planner:{provider:'anthropic'}}}).source,'project-role');
  assert.deepEqual(settingsArgs(field('Modelos','provider.planner'),'--inherit'),['config','role-provider','planner','--inherit']);
});
test('API static catalog only reads matching local SDK IDs and never calls credential/model access',async t=>{
  const p=fixture(t);
  writeFileSync(join(p.agentDir,'config.json'),'{"provider":"anthropic","agents":{"planner":{"model":"missing"}}}');
  writeFileSync(join(p.agentDir,'authentication.json'),'{"schema":1,"mode":"api-key","provider":"anthropic"}');
  const calls:string[]=[];
  const catalog=async():Promise<ModelCatalog<BasicModel>>=>({
    isUsingSubscription:()=>assert.fail('no subscription inspection'),
    getAvailable:async()=>assert.fail('no remote availability'),
    getModel:()=>assert.fail('no model selection'),
    setRuntimeApiKey:async()=>assert.fail('no credential'),
    getModels:provider=>{calls.push(provider);return [{provider:'anthropic',id:'fixture-a'},{provider:'openai',id:'wrong-provider'},{provider:'anthropic',id:'bad id'},{provider:'anthropic',id:'fixture-a'}];},
  });
  const r=await runDeveloperCommand(['doctor','--json','--api-catalog'],{...p,apiCatalog:catalog});
  const report=r.output as Awaited<ReturnType<typeof diagnose>>;
  assert.deepEqual(report.availableModels,['fixture-a']);
  assert.deepEqual(report.modelCatalog,{source:'api-static',provider:'anthropic',verifiedAccess:false,total:1,truncated:false});
  assert.equal(report.checks.find(c=>c.id==='catalog')?.status,'not-checked');
  assert.equal(report.checks.find(c=>c.id==='catalog.planner')?.status,'warning');
  assert.deepEqual(calls,['anthropic']);
  assert.deepEqual(createSettingsEditor(field('Modelos','model.planner'),report)?.choices,['--inherit','fixture-a','missing']);
  await assert.rejects(runDeveloperCommand(['doctor','--models','--api-catalog'],{...p,apiCatalog:catalog,catalog}),/Uso/);
  const subscription=await diagnose({...p,env:{YOUR_GEAR_AUTH_MODE:'pi-subscription'}},p.signal,async()=>assert.fail('must not load API catalog'),'api-static');
  assert.equal(subscription.modelCatalog,undefined);
});
test('API binding can be changed explicitly before global provider, old env key prevents rebind',async t=>{
  const p=fixture(t);
  const binding=field('Autenticación','auth.provider');
  assert.deepEqual(settingsArgs(binding,'anthropic'),['config','auth','api-key','anthropic']);
  await runDeveloperCommand(['config','auth','api-key','openai'],p);
  await assert.rejects(runDeveloperCommand(settingsArgs(binding,'anthropic'),{...p,env:{YOUR_GEAR_API_KEY:'PRIVATE_KEY'}}),/Retirá el override/);
  await runDeveloperCommand(settingsArgs(binding,'anthropic'),p);
  assert.equal(readAuthPreference(p.agentDir).mode,'api-key');
  assert.throws(()=>readConfiguration(['hi'],{}, {},'default',readAuthPreference(p.agentDir)),/proveedor API autorizado/);
  await runDeveloperCommand(['config','provider','anthropic'],p);
  const settings=readSettings(p.cwd,p.agentDir);
  const config=readConfiguration(['hi'],{},settings,'default',readAuthPreference(p.agentDir),'fixture-key');
  assert.equal(config.provider,'anthropic');assert.equal(config.apiKey,'fixture-key');
  const report=await diagnose(p,p.signal);
  assert.deepEqual(createSettingsEditor(field('Modelos','provider'),report)?.choices,['--inherit','anthropic']);
});

test('wizard explicit provider binding goes through approval and uses API catalog next',async t=>{
  const p=fixture(t),calls:string[][]=[];
  const apiCatalog=async():Promise<ModelCatalog<BasicModel>>=>({
    isUsingSubscription:()=>assert.fail('no subscription'),getAvailable:async()=>assert.fail('no inference'),
    getModel:()=>assert.fail('no model selection'),setRuntimeApiKey:async()=>assert.fail('no key'),
    getModels:provider=>[{provider,id:'fixture-model'}],
  });
  const s=new TuiSession(parseLaunch([]),async(args,ports,controller)=>{
    calls.push([...args]);
    const result=await runDeveloperCommand(args,{...p,signal:controller.signal,apiCatalog,approve:description=>ports.approve(description,controller.signal,()=>controller.abort(),binary('preference'))});
    if(args[0]==='doctor')ports.observe?.({kind:'presentation',data:{kind:'doctor',value:result.output as Awaited<ReturnType<typeof diagnose>>}});
    return {exitCode:result.exitCode,cleanupFailed:false,cleanupUncertain:false};
  });
  await s.openWizard();await s.advanceWizard();s.toggleWizardProvider();
  const invalid=await s.advanceWizard('https://bad');
  assert.equal(invalid,undefined);assert.equal(calls.length,1);
  const rejected=s.advanceWizard('anthropic');await new Promise<void>(r=>setImmediate(r));s.answer(s.gate!.id,'');await rejected;
  assert.equal(readAuthPreference(p.agentDir).mode,undefined);
  const accepted=s.advanceWizard('anthropic');await new Promise<void>(r=>setImmediate(r));s.answer(s.gate!.id,'s');await accepted;
  assert.deepEqual(readAuthPreference(p.agentDir),{schema:1,mode:'api-key',provider:'anthropic'});
  assert.equal(s.wizard?.providerEditing,false);
  await s.wizardDiagnostic(true);
  assert.deepEqual(s.doctor?.availableModels,['fixture-model']);
  await s.advanceWizard();
  assert.equal(s.wizard?.step,'model');assert.equal(calls.at(-1)?.[2],'--api-catalog');
  s.cancelDraft();
});
