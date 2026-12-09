import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {onboardingState} from '../src/developer/onboarding.ts';
import {runDeveloperCommand} from '../src/developer/commands.ts';
import {diagnose} from '../src/developer/doctor.ts';
import {TuiSession,parseLaunch} from '../src/tui/session.ts';
import {renderShell} from '../src/tui/layout.ts';
import {wizardMenu} from '../src/tui/wizard-menu.ts';
import {visibleWidth} from '@earendil-works/pi-tui';

test('new setup is read-only until approval, existing or invalid config is preserved',async t=>{
  const root=mkdtempSync(join(tmpdir(),'gear-onboard-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'repo'),agentDir=join(root,'user');mkdirSync(cwd);
  const signal=new AbortController().signal;
  const ports={cwd,agentDir,env:{YOUR_GEAR_API_KEY:'PRIVATE_KEY'},interactive:true,nodeVersion:'22.19.0',signal,ask:async()=>assert.fail('explicit setup never prompts for model'),approve:async()=>true,catalog:async()=>assert.fail('no catalog')};
  assert.equal(onboardingState(agentDir),'new');
  assert.equal((await diagnose(ports,signal)).onboarding,'new');
  assert.equal(existsSync(agentDir),false);
  const rejected=await runDeveloperCommand(['setup','--automatic'],{...ports,approve:async()=>false});
  assert.equal(rejected.exitCode,1);assert.equal(existsSync(agentDir),false);
  await assert.rejects(runDeveloperCommand(['setup','--automatic'],{...ports,interactive:false}),/terminal interactiva/);
  await assert.rejects(runDeveloperCommand(['setup','--model','--version'],ports),/Uso/);
  const applied=await runDeveloperCommand(['setup','--model','fixture-model'],ports);
  assert.equal(applied.exitCode,0);assert.equal(onboardingState(agentDir),'configured');
  const raw=readFileSync(join(agentDir,'config.json'),'utf8');
  assert.deepEqual(JSON.parse(raw),{provider:'openai',model:'fixture-model'});
  assert.doesNotMatch(raw,/PRIVATE_KEY/);
  await runDeveloperCommand(['setup','--automatic'],{...ports,approve:async()=>assert.fail('existing no approval')});
  assert.equal(readFileSync(join(agentDir,'config.json'),'utf8'),raw);
  writeFileSync(join(agentDir,'config.json'),'invalid');
  assert.equal(onboardingState(agentDir),'invalid');
  await assert.rejects(runDeveloperCommand(['setup','--automatic'],ports));
  assert.equal(readFileSync(join(agentDir,'config.json'),'utf8'),'invalid');
});
test('wizard routes only explicit setup/catalog/doctor and never automatically infers',async t=>{
  const root=mkdtempSync(join(tmpdir(),'gear-wizard-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'repo'),agentDir=join(root,'user');mkdirSync(cwd);
  const calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p,c)=>{
    calls.push([...args]);
    const ports={cwd,agentDir,env:{},interactive:true,nodeVersion:'22.19.0',signal:c.signal,ask:async()=>assert.fail('not used'),approve:async(description:string)=>p.approve(description,c.signal,()=>c.abort(),{kind:'preference',choices:'binary'})};
    if(args[0]==='doctor'){const report=await diagnose(ports,c.signal,args.includes('--models')?async()=>({isUsingSubscription:()=>true,getAvailable:async()=>[{provider:'openai',id:'fixture-model'}],getModels:()=>[{provider:'openai-codex',id:'fixture-model'}],getModel:()=>undefined,setRuntimeApiKey:async()=>assert.fail('no key')}):undefined);p.observe?.({kind:'presentation',data:{kind:'doctor',value:report}});return {exitCode:report.summary.errors?1:0,cleanupFailed:false,cleanupUncertain:false};}
    const result=await runDeveloperCommand(args,ports);
    return {exitCode:result.exitCode,cleanupFailed:false,cleanupUncertain:false};
  });
  const step=()=>s.wizard?.step;
  await s.openWizard();assert.equal(step(),'welcome');
  s.selectNext();assert.equal(s.view,'settings');
  await s.advanceWizard();await s.wizardDiagnostic(true);assert.deepEqual(s.doctor?.availableModels,['fixture-model']);await s.advanceWizard();assert.equal(step(),'model');
  for(const width of [40,80,120]){
    const frame=renderShell(s,width,12,{title:'YOUR GEAR',workspace:'fixture',inputLine:'> ',color:false});
    assert.equal(frame.lines.length,12);assert.ok(frame.lines.every(line=>visibleWidth(line)<=width));
    assert.match(frame.lines.join('\n'),/FIRST RUN WIZARD/);
  }
  s.manualWizardModel();await s.advanceWizard('--version');assert.equal(step(),'model');
  await s.advanceWizard('fixture-model');assert.equal(step(),'review');
  assert.equal(existsSync(agentDir),false);
  const rejected=s.advanceWizard();await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(s.gate?.spec?.kind,'preference');s.answer(s.gate!.id,'');await rejected;
  assert.equal(existsSync(agentDir),false);assert.equal(step(),'review');
  const accepted=s.advanceWizard();await new Promise<void>(resolve=>setImmediate(resolve));
  s.answer(s.gate!.id,'s');await accepted;
  assert.equal(step(),'finish');assert.equal(onboardingState(agentDir),'configured');
  await s.advanceWizard();assert.equal(s.view,'session');assert.equal(s.wizard,undefined);
  await s.openWizard();await s.advanceWizard();await s.advanceWizard();assert.equal(step(),'finish');
  assert.deepEqual(calls,[['doctor','--json'],['doctor','--json','--models'],['setup','--model','fixture-model'],['setup','--model','fixture-model'],['doctor','--json'],['doctor','--json']]);
  s.cancelDraft();assert.equal(s.wizard,undefined);
});

test('wizard YTK preflight explains blocked installation without invoking component and remains skippable',async t=>{
  const root=mkdtempSync(join(tmpdir(),'gear-wizard-component-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const agentDir=join(root,'user'),calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p,c)=>{
    calls.push([...args]);
    const ports={cwd:root,agentDir,env:{},interactive:true,signal:c.signal,ask:async()=>assert.fail('no setup'),approve:async()=>assert.fail('no approval for untrusted release')};
    const result=await runDeveloperCommand(args,ports);
    if(args[0]==='component')p.observe?.({kind:'presentation',data:{kind:'component-install',value:result.output as Awaited<ReturnType<typeof import('../src/components/install.ts').installYtk>>}});
    return {exitCode:result.exitCode,cleanupFailed:false,cleanupUncertain:false};
  });
  await s.openWizard();s.wizard!.step='finish';
  const frame=renderShell(s,100,24,{title:'YOUR GEAR',workspace:'fixture',inputLine:'> ',color:false}).lines.join('\n');
  assert.match(frame,/Instalación YTK no disponible/);
  assert.doesNotMatch(frame,/F8 instalar|F8: instalar/);
  await s.wizardInstallYtk();
  assert.match(s.wizard?.error??'',/release compatible|Plataforma no soportada/);
  assert.match(s.wizard?.error??'',/Enter: continuar sin instalar/);
  assert.deepEqual(calls,[['doctor','--json']]);
  assert.equal(existsSync(agentDir),false);
  await s.advanceWizard();assert.equal(s.view,'session');assert.equal(s.wizard,undefined);
});

test('wizard can request configuration without requiring installation or model execution',async()=>{
  const calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p)=>{
    calls.push([...args]);
    if(args[0]==='component'){
      p.observe?.({kind:'presentation',data:{kind:'component-registration',value:{status:'blocked',reason:'Falta release compatible'}}});
      return {exitCode:1,cleanupFailed:false,cleanupUncertain:false};
    }
    return {exitCode:0,cleanupFailed:false,cleanupUncertain:false};
  });
  await s.openWizard();s.wizard!.step='finish';
  await s.wizardRegisterYtk();
  assert.match(s.wizard?.error??'',/Falta release compatible/);
  assert.deepEqual(calls,[['doctor','--json'],['component','register','ytk-memory']]);
  await s.advanceWizard();assert.equal(s.view,'session');
});

test('guided wizard keyboard menu has back and skip, with no implicit component or model action',async()=>{
  const calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args)=>{calls.push([...args]);return {exitCode:0,cleanupFailed:false,cleanupUncertain:false};});
  await s.openWizard();
  await s.chooseWizardAction();assert.equal(s.wizard?.step,'auth');
  s.moveWizardMenu(1);
  assert.equal(wizardMenu(s.wizard!)[s.wizard!.menuIndex!].id,'pi');
  s.wizardBack();assert.equal(s.wizard?.step,'welcome');
  s.moveWizardMenu(-1);await s.chooseWizardAction();
  assert.equal(s.wizard,undefined);assert.equal(s.view,'session');
  assert.deepEqual(calls,[['doctor','--json']]);
});
test('guided memory menu never offers unapproved install, registration or probe',()=>{
  const ids=wizardMenu({step:'finish',index:0,manual:false}).map(x=>x.id);
  assert.ok(ids.includes('next'));
  assert.ok(ids.includes('diagnose'));
  for(const action of ['install','register','probe'])assert.ok(!ids.includes(action as typeof ids[number]));
});
