import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtempSync,mkdirSync,realpathSync,writeFileSync,readFileSync,rmSync,existsSync,linkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runDeveloperCommand} from '../src/developer/commands.ts';
import {diagnose} from '../src/developer/doctor.ts';
import {parseBundle,makeBundle,applyBundle} from '../src/developer/portable-preferences.ts';
import {sections,settingsFields,settingsArgs,createSettingsEditor,fieldValue} from '../src/tui/settings-center.ts';

function fixture(t:TestContext){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'gear-portability-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'repo'),agentDir=join(root,'user');
  mkdirSync(cwd);mkdirSync(agentDir,{mode:0o700});
  const ports={cwd,agentDir,env:{},interactive:true,nodeVersion:'22.19.0',signal:new AbortController().signal,approve:async()=>true,ask:async()=>''};
  const ask=(...answers:string[])=>async()=>answers.shift()??assert.fail('unexpected question');
  return {root,cwd,agentDir,ports,ask,project:join(cwd,'.your-gear','config.json'),user:join(agentDir,'config.json'),runtime:join(agentDir,'runtime.json')};
}
test('project model editing is explicit, isolated and shows stored vs effective values',async t=>{
  const f=fixture(t);
  await runDeveloperCommand(['config','model','planner','user-plan'],f.ports);
  assert.equal((await runDeveloperCommand(['config','project','model','planner','project-plan'],f.ports)).exitCode,0);
  assert.deepEqual(JSON.parse(readFileSync(f.user,'utf8')),{agents:{planner:{model:'user-plan'}}});
  assert.deepEqual(JSON.parse(readFileSync(f.project,'utf8')),{agents:{planner:{model:'project-plan'}}});
  const report=await diagnose({...f.ports,env:{YOUR_GEAR_PLANNER_MODEL:'env-plan'}},f.ports.signal);
  const fields=settingsFields(sections.findIndex(s=>s.label==='Modelos'),report);
  const user=fields.find(f=>f.id==='model.planner'&&!f.targetScope)!,project=fields.find(f=>f.id==='model.planner'&&f.targetScope==='project')!;
  assert.equal(fieldValue(user,report).stored,'user-plan');
  assert.equal(fieldValue(project,report).stored,'project-plan');
  assert.equal(fieldValue(project,report).value,'env-plan');
  assert.equal(createSettingsEditor(project,report)?.initial,'project-plan');
  assert.deepEqual(settingsArgs(project,'--inherit'),['config','project','model','planner','--inherit']);
  await runDeveloperCommand(settingsArgs(project,'--inherit'),f.ports);
  assert.deepEqual(JSON.parse(readFileSync(f.project,'utf8')),{});
  await assert.rejects(runDeveloperCommand(['config','project','provider','anthropic'],f.ports));
  await assert.rejects(runDeveloperCommand(['config','project','runtime','maxRetries','3'],f.ports));
});
test('project rejection and concurrent project or user edit preserve observed state',async t=>{
  const f=fixture(t);
  const args=['config','project','model','planner','fixture'];
  assert.equal((await runDeveloperCommand(args,{...f.ports,approve:async()=>false})).exitCode,1);
  assert.equal(existsSync(f.project),false);
  await assert.rejects(runDeveloperCommand(args,{...f.ports,approve:async()=>{
    mkdirSync(join(f.cwd,'.your-gear'));writeFileSync(f.project,'{"model":"external"}');return true;
  }}));
  assert.equal(readFileSync(f.project,'utf8'),'{"model":"external"}');
  await assert.rejects(runDeveloperCommand(args,{...f.ports,approve:async()=>{
    writeFileSync(f.user,'{"model":"external-user"}');return true;
  }}));
  assert.equal(readFileSync(f.project,'utf8'),'{"model":"external"}');
});
test('bundle schema excludes credentials, policies, providers, title, telemetry opt-in and paths',()=>{
  for(const [group,key,value] of [['runtime','telemetry',true],['runtime','telemetryStorage',true],['runtime','tuiTitle','secret'],['runtime','apiKey','secret'],['runtime','memory',true],['models','provider','openai'],['models','model.default','https://secret.invalid'],['runtime','maxRetries',6],['runtime','maxRetries','2'],['runtime','tuiDefaultRoute','task']]){
    assert.throws(()=>parseBundle(JSON.stringify({schema:1,group,values:{[String(key)]:value}})));
  }
  assert.throws(()=>parseBundle('{"schema":2,"group":"runtime","values":{"maxRetries":1}}'));
  assert.throws(()=>parseBundle('{"schema":1,"group":"runtime","values":{"__proto__":null}}'));
  assert.throws(()=>parseBundle('{"schema":1,"group":"models","values":{"model.default":"ok"},"auth":"secret"}'));
  const before={raw:'{"schema":1,"values":{"maxRetries":3,"telemetry":true,"tuiTitle":"private"}}'};
  const b=makeBundle('runtime',before,['maxRetries','timeoutMs']);
  assert.deepEqual(b.values,{maxRetries:3,timeoutMs:null});
  assert.doesNotMatch(JSON.stringify(b),/private|telemetry|tuiTitle/);
  assert.deepEqual(applyBundle(parseBundle('{"schema":1,"group":"runtime","values":{"maxRetries":null}}'),before,['maxRetries']),{schema:1,values:{telemetry:true,tuiTitle:'private'}});
});
test('export, preview and selective restore use one reviewed file and retain excluded preferences',async t=>{
  const f=fixture(t);
  writeFileSync(f.runtime,'{"schema":1,"values":{"maxRetries":2,"telemetry":true,"tuiTitle":"private"}}',{mode:0o600});
  const e=await runDeveloperCommand(['config','portable','export'],{...f.ports,ask:f.ask('runtime','user','maxRetries,timeoutMs')});
  assert.equal(e.exitCode,0);
  const path=(e.output as {path:string}).path;
  assert.deepEqual(JSON.parse(readFileSync(path,'utf8')).values,{maxRetries:2,timeoutMs:null});
  writeFileSync(f.runtime,'{"schema":1,"values":{"maxRetries":4,"timeoutMs":1000,"telemetry":false,"tuiTitle":"keep"}}',{mode:0o600});
  const raw=readFileSync(f.runtime,'utf8');
  const preview=await runDeveloperCommand(['config','portable','preview'],{...f.ports,ask:f.ask(path,'user','all'),approve:async()=>assert.fail('preview no approval')});
  assert.equal(preview.exitCode,0);assert.equal(readFileSync(f.runtime,'utf8'),raw);
  const rejected=await runDeveloperCommand(['config','portable','import'],{...f.ports,ask:f.ask(path,'user','all'),approve:async()=>false});
  assert.equal(rejected.exitCode,1);assert.equal(readFileSync(f.runtime,'utf8'),raw);
  await runDeveloperCommand(['config','portable','import'],{...f.ports,ask:f.ask(path,'user','maxRetries')});
  assert.deepEqual(JSON.parse(readFileSync(f.runtime,'utf8')).values,{maxRetries:2,timeoutMs:1000,telemetry:false,tuiTitle:'keep'});
  await assert.rejects(runDeveloperCommand(['config','portable','import'],{...f.ports,ask:f.ask(path,'project','all')}));
  const before=readFileSync(f.runtime,'utf8');
  await assert.rejects(runDeveloperCommand(['config','portable','import'],{...f.ports,ask:f.ask(path,'user','timeoutMs'),approve:async()=>{
    writeFileSync(path,'{"schema":1,"group":"runtime","values":{"timeoutMs":500}}');return true;
  }}));
  assert.equal(readFileSync(f.runtime,'utf8'),before);
  linkSync(path,join(f.root,'alias.json'));
  await assert.rejects(runDeveloperCommand(['config','portable','preview'],{...f.ports,ask:f.ask(path,'user','all')}));
});
test('project model bundle restores only selected model without importing trust',async t=>{
  const f=fixture(t);
  await runDeveloperCommand(['config','project','provider','openai'],f.ports);
  await runDeveloperCommand(['config','project','model','planner','saved-plan'],f.ports);
  const result=await runDeveloperCommand(['config','portable','export'],{...f.ports,ask:f.ask('models','project','model.planner')});
  const path=(result.output as {path:string}).path;
  await runDeveloperCommand(['config','project','model','planner','new-plan'],f.ports);
  await runDeveloperCommand(['config','portable','import'],{...f.ports,ask:f.ask(path,'project','all')});
  assert.deepEqual(JSON.parse(readFileSync(f.project,'utf8')),{provider:'openai',agents:{planner:{model:'saved-plan'}}});
  assert.equal(existsSync(join(f.agentDir,'authentication.json')),false);
});
