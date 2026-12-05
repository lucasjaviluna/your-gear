import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync,existsSync,linkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runDeveloperCommand,developerCommand} from '../src/developer/commands.ts';
import {diagnose,readDeveloperSettings,formatDoctor} from '../src/developer/doctor.ts';
import {readConfigSnapshot} from '../src/developer/preferences.ts';
import {readSettings,readConfiguration} from '../src/config.ts';
import {readConnectorPolicy,connectorEnabled} from '../src/connectors/policy.ts';
import {acquireWorkspaceLock} from '../src/reliability/workspace-lock.ts';
import type {BasicModel,ModelCatalog} from '../src/model-selection.ts';

function fixture(t:{after:(fn:()=>void)=>void}){
  const root=mkdtempSync(join(tmpdir(),'gear-dx-')),cwd=join(root,'workspace'),agentDir=join(root,'user');
  mkdirSync(cwd);
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const env:NodeJS.ProcessEnv={};
  const signal=new AbortController().signal;
  const ports={cwd,agentDir,env,signal,nodeVersion:'22.19.0',interactive:true,ask:async(_message:string)=>'',approve:async(_message:string)=>true};
  return {root,cwd,agentDir,env,signal,ports};
}
function catalog(subscription=true):ModelCatalog<BasicModel>{
  return {
    isUsingSubscription:()=>subscription,
    getAvailable:async()=>[{provider:'openai',id:'fixture-a'},{provider:'openai',id:'fixture-b'},{provider:'openai',id:'api-only'}],
    getModels:()=>[{provider:'openai-codex',id:'fixture-a'},{provider:'openai-codex',id:'fixture-b'}],
    getModel:()=>assert.fail('unexpected API lookup'),
    setRuntimeApiKey:async()=>assert.fail('must not set API key'),
  };
}
test('setup preview and offline doctor do not create directories or invoke a model',async t=>{
  const f=fixture(t);
  const no=async()=>assert.fail('unexpected interaction');
  const ports={...f.ports,interactive:false,ask:no,approve:no,catalog:no};
  assert.equal(developerCommand(['setup']),true);
  assert.equal(developerCommand(['--auto','setup']),false);
  const setup=await runDeveloperCommand(['setup','--preview'],ports);
  assert.equal(setup.exitCode,0);
  assert.match(JSON.stringify(setup.output),/"status":"preview"/);
  const doctor=await runDeveloperCommand(['doctor','--json'],ports);
  assert.equal(doctor.exitCode,0);
  assert.match(JSON.stringify(doctor.output),/"id":"auth","status":"not-checked"/);
  assert.equal(existsSync(f.agentDir),false);
  await assert.rejects(runDeveloperCommand(['setup'],ports),/terminal interactiva/);
  assert.equal(existsSync(f.agentDir),false);
});
test('guided setup preserves existing configuration, exact preview, no credentials or policy side effects',async t=>{
  const f=fixture(t);
  let preview='';
  const p={...f.ports,env:{YOUR_GEAR_API_KEY:'PRIVATE_SECRET'},ask:async()=> 'fixture-a',approve:async(s:string)=>{preview=s;return true;}};
  const result=await runDeveloperCommand(['setup'],p);
  assert.equal(result.exitCode,0);
  const path=join(f.agentDir,'config.json'),raw=readFileSync(path,'utf8');
  assert.deepEqual(JSON.parse(raw),{provider:'openai',model:'fixture-a'});
  assert.ok(preview.endsWith(raw));
  assert.doesNotMatch(preview+raw+JSON.stringify(result.output),/PRIVATE_SECRET/);
  assert.equal(existsSync(join(f.agentDir,'connectors.json')),false);
  const second=await runDeveloperCommand(['setup'],{...p,ask:async()=>assert.fail(),approve:async()=>assert.fail()});
  assert.match(JSON.stringify(second.output),/already-configured/);
  assert.equal(readFileSync(path,'utf8'),raw);
});
test('rejection, cancellation and concurrent edit leave original file untouched',async t=>{
  const f=fixture(t);
  const rejected=await runDeveloperCommand(['setup'],{...f.ports,approve:async()=>false});
  assert.equal(rejected.exitCode,1);assert.equal(existsSync(f.agentDir),false);
  mkdirSync(f.agentDir);
  const path=join(f.agentDir,'config.json');
  writeFileSync(path,'{"model":"before"}');
  await assert.rejects(runDeveloperCommand(['config','model','default','after'],{...f.ports,approve:async()=>{writeFileSync(path,'{"model":"concurrent"}');return true;}}),/modificada/);
  assert.equal(readFileSync(path,'utf8'),'{"model":"concurrent"}');
  const controller=new AbortController();
  await assert.rejects(runDeveloperCommand(['config','model','default','after'],{...f.ports,signal:controller.signal,approve:async()=>{controller.abort();return true;}}),/cancelada/);
  assert.equal(readFileSync(path,'utf8'),'{"model":"concurrent"}');
});
test('model selection preserves unrelated roles, project precedence and environment precedence; inherit removes only user preference',async t=>{
  const f=fixture(t);mkdirSync(f.agentDir);mkdirSync(join(f.cwd,'.your-gear'));
  const path=join(f.agentDir,'config.json'),project=join(f.cwd,'.your-gear','config.json');
  writeFileSync(path,JSON.stringify({provider:'openai',model:'user',agents:{planner:{provider:'openai',model:'old'},verifier:{model:'verify'}}}));
  writeFileSync(project,'{"model":"project","agents":{"planner":{"model":"project-plan"}}}');
  await runDeveloperCommand(['config','model','planner','new-plan'],f.ports);
  assert.deepEqual(JSON.parse(readFileSync(path,'utf8')).agents,{planner:{provider:'openai',model:'new-plan'},verifier:{model:'verify'}});
  const p={...f.ports,env:{YOUR_GEAR_MODEL:'env-model',YOUR_GEAR_PLANNER_MODEL:'env-plan'}};
  const view=readDeveloperSettings(p);
  assert.equal(view.roles.find(r=>r.role==='planner')?.model,'env-plan');
  assert.equal(view.roles.find(r=>r.role==='planner')?.modelSource,'environment-role');
  assert.equal(view.roles.find(r=>r.role==='default')?.modelSource,'environment');
  assert.equal(readDeveloperSettings(f.ports).roles.find(r=>r.role==='planner')?.modelSource,'project-role');
  assert.equal(readConfiguration(['x'],p.env,readSettings(f.cwd,f.agentDir),'planner').modelId,'env-plan');
  await runDeveloperCommand(['config','model','planner','--inherit'],f.ports);
  assert.deepEqual(JSON.parse(readFileSync(path,'utf8')).agents.planner,{provider:'openai'});
  assert.equal(readFileSync(project,'utf8'),'{"model":"project","agents":{"planner":{"model":"project-plan"}}}');
});
test('provider preferences cannot turn on billed API implicitly; key not persisted or printed',async t=>{
  const f=fixture(t);
  await assert.rejects(runDeveloperCommand(['config','provider','anthropic'],f.ports),/Proveedor\/modo/);
  assert.equal(existsSync(f.agentDir),false);
  const p={...f.ports,env:{YOUR_GEAR_AUTH_MODE:'api-key',YOUR_GEAR_API_KEY:'PRIVATE_API_KEY'}};
  let preview='';
  const result=await runDeveloperCommand(['config','provider','anthropic'],{...p,approve:async(s:string)=>{preview=s;return true;}});
  assert.equal(result.exitCode,0);
  const raw=readFileSync(join(f.agentDir,'config.json'),'utf8');
  assert.deepEqual(JSON.parse(raw),{provider:'anthropic'});
  assert.doesNotMatch(preview+raw+JSON.stringify(result.output),/PRIVATE_API_KEY/);
  assert.equal(readDeveloperSettings(f.ports).roles[0].status,'error'); // subscription does not fall back
});
test('connector flags preserve registry and global deny; rag requires explicit user change',async t=>{
  const f=fixture(t);
  assert.equal(connectorEnabled(readConnectorPolicy(f.agentDir),'rag'),false);
  await runDeveloperCommand(['config','connector','mcp','off'],f.ports);
  const server=await runDeveloperCommand(['config','connector','mcp','on','fixture'],f.ports);
  assert.match(JSON.stringify(server.output),/"enabled":false/);
  await runDeveloperCommand(['config','connector','rag','on'],f.ports);
  const policy=readConnectorPolicy(f.agentDir);
  assert.equal(policy.mcp,false);assert.equal(policy.mcpServers?.fixture,true);
  assert.equal(connectorEnabled(policy,'rag'),true);
  assert.equal(existsSync(join(f.agentDir,'mcp.json')),false);
  assert.equal(existsSync(join(f.agentDir,'rag.json')),false);
  await assert.rejects(runDeveloperCommand(['config','connector','rag','on','server'],f.ports),/Uso/);
});
test('invalid configuration, hardlinked files and pending lock are not overwritten',async t=>{
  const f=fixture(t);mkdirSync(f.agentDir);
  const path=join(f.agentDir,'config.json');
  writeFileSync(path,'{"PRIVATE_UNKNOWN":"PRIVATE_VALUE"}');
  await assert.rejects(runDeveloperCommand(['config','model','default','model'],f.ports),error=>error instanceof Error&&!error.message.includes('PRIVATE_'));
  const invalid=await runDeveloperCommand(['doctor','--json'],f.ports);
  assert.equal(invalid.exitCode,1);assert.doesNotMatch(JSON.stringify(invalid.output),/PRIVATE_/);
  writeFileSync(path,'{}');
  const linked=join(f.root,'outside.json');linkSync(path,linked);
  assert.throws(()=>readConfigSnapshot(f.agentDir,'config.json'),/insegura/);
  rmSync(linked);
  mkdirSync(join(f.agentDir,'.preferences-lock'));
  await assert.rejects(runDeveloperCommand(['config','model','default','model'],f.ports),/Preferencias ocupadas/);
  assert.equal(readFileSync(path,'utf8'),'{}');
});
test('doctor isolates malformed limits, connector policy and busy workspace, reports actionable categories',async t=>{
  const f=fixture(t);mkdirSync(f.agentDir);
  writeFileSync(join(f.agentDir,'connectors.json'),'{"schema":2,"PRIVATE_CONFIG":true}');
  const lock=acquireWorkspaceLock(f.cwd,f.agentDir,f.signal);
  try{
    const report=await diagnose({...f.ports,env:{YOUR_GEAR_TIMEOUT_MS:'PRIVATE_INVALID',YOUR_GEAR_AUTH_MODE:'api-key'}},f.signal);
    for(const id of ['limits','connectors','workspace','auth'])assert.equal(report.checks.find(c=>c.id===id)?.status,'error',id);
    assert.doesNotMatch(JSON.stringify(report)+formatDoctor(report),/PRIVATE_|owner\.json/);
    assert.match(formatDoctor(report),/Resumen:/);
  }finally{lock.release();}
});
test('catalog check is explicit, shares Pi compatibility filter, detects missing models and login without inference',async t=>{
  const f=fixture(t);mkdirSync(f.agentDir);
  writeFileSync(join(f.agentDir,'config.json'),'{"model":"fixture-a","agents":{"planner":{"model":"api-only"}}}');
  let calls=0;
  const report=await diagnose(f.ports,f.signal,async()=>{calls++;return catalog();});
  assert.equal(calls,1);
  assert.deepEqual(report.availableModels,['fixture-a','fixture-b']);
  assert.equal(report.checks.find(c=>c.id==='catalog.default')?.status,'ok');
  assert.equal(report.checks.find(c=>c.id==='catalog.planner')?.status,'error');
  const noLogin=await diagnose(f.ports,f.signal,async()=>catalog(false));
  assert.equal(noLogin.checks.find(c=>c.id==='catalog')?.status,'error');
  const api=await diagnose({...f.ports,env:{YOUR_GEAR_AUTH_MODE:'api-key',YOUR_GEAR_API_KEY:'PRIVATE_API_KEY'}},f.signal,async()=>assert.fail());
  assert.equal(api.checks.find(c=>c.id==='catalog')?.status,'not-checked');
  assert.doesNotMatch(JSON.stringify(api),/PRIVATE_API_KEY/);
});
test('headless mutations fail, invalid arguments cannot request arbitrary writes',async t=>{
  const f=fixture(t);
  const p={...f.ports,interactive:false,approve:async()=>assert.fail()};
  await assert.rejects(runDeveloperCommand(['config','model','default','fixture-a'],p),/terminal interactiva/);
  await assert.rejects(runDeveloperCommand(['config','connector','mcp','on','../outside'],p),/Uso/);
  await assert.rejects(runDeveloperCommand(['config','model','unknown','fixture-a'],p),/Uso/);
  await assert.rejects(runDeveloperCommand(['doctor','--json','--json'],p),/Uso/);
  assert.equal(existsSync(f.agentDir),false);
});
