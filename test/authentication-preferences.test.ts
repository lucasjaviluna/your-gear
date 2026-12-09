import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readAuthPreference,resolveAuthPreference,parseAuthPreference} from '../src/configuration/authentication.ts';
import {readConfiguration,readSettings} from '../src/config.ts';
import {runDeveloperCommand} from '../src/developer/commands.ts';
import {diagnose} from '../src/developer/doctor.ts';
import {sections,settingsFields,settingsArgs} from '../src/tui/settings-center.ts';
import {TuiSession,parseLaunch} from '../src/tui/session.ts';
import {wizardSelected} from '../src/tui/wizard-menu.ts';

test('authentication preference is non-secret, user-only and bound to approved provider',async t=>{
  const root=mkdtempSync(join(tmpdir(),'gear-auth-choice-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'repo'),agentDir=join(root,'user');mkdirSync(cwd);mkdirSync(agentDir);mkdirSync(join(cwd,'.your-gear'));
  writeFileSync(join(cwd,'.your-gear','authentication.json'),'{"schema":1,"mode":"api-key","provider":"anthropic"}');
  const env={YOUR_GEAR_API_KEY:'PRIVATE_KEY'};
  const signal=new AbortController().signal;
  const ports={cwd,agentDir,env,signal,interactive:true,nodeVersion:'22.19.0',ask:async()=>assert.fail('no ask'),approve:async(description:string)=>{assert.doesNotMatch(description,/PRIVATE_KEY/);assert.match(description,/facturable/);return true;}};
  assert.equal(readConfiguration(['hello'],env,{},'default',readAuthPreference(agentDir)).authMode,'pi-subscription');
  const file=join(agentDir,'authentication.json');
  const rejected=await runDeveloperCommand(['config','auth','api-key'],{...ports,approve:async()=>false});
  assert.equal(rejected.exitCode,1);assert.equal(existsSync(file),false);
  await assert.rejects(runDeveloperCommand(['config','auth','api-key'],{...ports,interactive:false}),/terminal interactiva/);
  writeFileSync(join(cwd,'.your-gear','config.json'),'{"provider":"anthropic"}');
  await runDeveloperCommand(['config','auth','api-key'],ports);
  const saved=readAuthPreference(agentDir);
  assert.deepEqual(saved,{schema:1,mode:'api-key',provider:'openai'});
  assert.doesNotMatch(readFileSync(file,'utf8'),/PRIVATE_KEY/);
  assert.throws(()=>readConfiguration(['hello'],env,readSettings(cwd,agentDir),'default',saved),/proveedor API autorizado/);
  assert.throws(()=>readConfiguration(['hello'],{...env,YOUR_GEAR_AUTH_MODE:'api-key',YOUR_GEAR_PROVIDER:'anthropic'},{},'planner',saved),/proveedor API autorizado/);
  assert.equal(readConfiguration(['hello'],env,{},'planner',saved).apiKey,'PRIVATE_KEY');
  assert.equal(readConfiguration(['hello'],{...env,YOUR_GEAR_AUTH_MODE:'pi-subscription'},{},'default',saved).apiKey,undefined);
  const report=await diagnose(ports,signal);
  assert.equal(report.settings?.authentication.boundProvider,'openai');
  assert.equal(report.settings?.authentication.source,'user');
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE_KEY/);
  await runDeveloperCommand(['config','auth','--inherit'],ports);
  assert.equal(resolveAuthPreference(env,readAuthPreference(agentDir)).mode,'pi-subscription');
  const field=settingsFields(sections.findIndex(s=>s.label==='Autenticación')).find(f=>f.id==='auth.mode')!;
  assert.deepEqual(settingsArgs(field,'api-key'),['config','auth','api-key']);
  assert.throws(()=>settingsArgs(field,'PRIVATE_KEY'),/inválido/);
});
test('authentication schema rejects secrets, unknown fields and unbound API mode',()=>{
  for(const value of [{schema:1,mode:'api-key'},{schema:1,mode:'pi-subscription',provider:'openai'},{schema:1,apiKey:'PRIVATE_KEY'},{schema:2},{schema:1,mode:'api-key',provider:'https://evil'}]){
    assert.throws(()=>parseAuthPreference(JSON.stringify(value)),/authentication.json/);
  }
  assert.equal(resolveAuthPreference({YOUR_GEAR_AUTH_MODE:'api-key'},{schema:1,mode:'pi-subscription'}).source,'environment');
});

test('wizard selection requires separate explicit preference approval',async t=>{
  const root=mkdtempSync(join(tmpdir(),'gear-auth-wizard-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'repo'),agentDir=join(root,'user');mkdirSync(cwd);
  const calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p,c)=>{
    calls.push([...args]);
    const ports={cwd,agentDir,env:{},interactive:true,nodeVersion:'22.19.0',signal:c.signal,ask:async()=>assert.fail('no ask'),approve:async(description:string)=>p.approve(description,c.signal,()=>c.abort(),{kind:'preference',choices:'binary'})};
    if(args[0]==='doctor'){const report=await diagnose(ports,c.signal);p.observe?.({kind:'presentation',data:{kind:'doctor',value:report}});return {exitCode:report.summary.errors?1:0,cleanupFailed:false,cleanupUncertain:false};}
    const result=await runDeveloperCommand(args,ports);return {exitCode:result.exitCode,cleanupFailed:false,cleanupUncertain:false};
  });
  await s.openWizard();await s.chooseWizardAction();
  assert.equal(s.wizard?.step,'auth');
  const api=wizardSelected(s.wizard!,s.doctor).items.findIndex(item=>item.id==='api');
  assert.ok(api>0);
  s.moveWizardMenu(api);
  assert.equal(calls.length,1);assert.equal(s.gate,undefined);
  assert.equal(existsSync(agentDir),false);
  const waitApproval=async()=>{
    for(let i=0;i<20&&!s.gate;i++)await new Promise<void>(resolve=>setImmediate(resolve));
    assert.ok(s.gate);
    assert.equal(s.gate.spec?.kind,'preference');
    assert.match(s.gate.description,/facturable/);
    return s.gate.id;
  };
  const rejected=s.chooseWizardAction();
  assert.equal(s.answer(await waitApproval(),''),true);await rejected;
  assert.equal(existsSync(agentDir),false);
  assert.equal(s.wizard?.authChoice,undefined);
  assert.equal(s.gate,undefined);
  // A rejected choice cannot be replayed through the old pending-intent path.
  await s.applyWizardAuth();assert.equal(calls.length,2);
  // The user explicitly chooses the API option again and receives a fresh gate.
  const menu=wizardSelected(s.wizard!,s.doctor);
  s.moveWizardMenu(-menu.index);s.moveWizardMenu(api);
  assert.equal(calls.length,2);
  const accepted=s.chooseWizardAction();
  assert.equal(s.answer(await waitApproval(),'s'),true);await accepted;
  assert.equal(readAuthPreference(agentDir).mode,'api-key');
  assert.equal(s.doctor?.settings?.authentication.apiKeyConfigured,false);
  assert.equal(s.wizard?.authChoice,undefined);
  s.cancelDraft();assert.equal(readAuthPreference(agentDir).mode,'api-key');
  assert.equal(existsSync(join(agentDir,'config.json')),false);
  assert.deepEqual(calls,[['doctor','--json'],['config','auth','api-key'],['config','auth','api-key'],['doctor','--json']]);
});
