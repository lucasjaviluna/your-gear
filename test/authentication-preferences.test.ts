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
