import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseRuntimeFile,resolveRuntimePreferences,editRuntimeFile,runtimeKeys,runtimeSchema} from '../src/configuration/runtime-settings.ts';
import {resolveRuntime} from '../src/configuration/service.ts';
import {readOperationLimits} from '../src/reliability/operation-budget.ts';
import {readDeadlineMs} from '../src/reliability/deadline.ts';
import {readStorageLimits} from '../src/telemetry/storage.ts';
import {runDeveloperCommand} from '../src/developer/commands.ts';
import {diagnose} from '../src/developer/doctor.ts';
import {readConfiguration,resolveModelPreference} from '../src/config.ts';

function fixture(t:TestContext){
  const root=mkdtempSync(join(tmpdir(),'gear-runtime-settings-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'project'),agentDir=join(root,'user');
  mkdirSync(cwd);mkdirSync(agentDir);
  const ports={cwd,agentDir,env:{},interactive:true,signal:new AbortController().signal,nodeVersion:'22.19.0',ask:async()=>'',approve:async()=>true};
  return {cwd,agentDir,ports,path:join(agentDir,'runtime.json')};
}
test('typed preferences preserve defaults, environment precedence and secret isolation',()=>{
  const values=parseRuntimeFile('{"schema":1,"values":{"maxRetries":2,"timeoutMs":5000,"telemetry":true,"telemetryStorage":true,"telemetryMaxRuns":12,"tuiColor":true}}').values;
  const env={YOUR_GEAR_MAX_RETRIES:'0',YOUR_GEAR_TELEMETRY:'0',YOUR_GEAR_API_KEY:'SECRET',NO_COLOR:'1'};
  const resolved=resolveRuntimePreferences(values,env);
  assert.equal(readOperationLimits(resolved.env).maxRetries,0);
  assert.equal(readDeadlineMs(resolved.env.YOUR_GEAR_TIMEOUT_MS),5000);
  assert.equal(readStorageLimits(resolved.env).maxRuns,12);
  assert.equal(resolved.env.YOUR_GEAR_TELEMETRY,'0');
  assert.equal(resolved.rows.find(r=>r.key==='tuiColor')?.value,false);
  assert.equal(resolved.rows.find(r=>r.key==='maxRetries')?.source,'environment');
  assert.equal(resolved.rows.find(r=>r.key==='timeoutMs')?.source,'user');
  assert.equal(resolved.rows.find(r=>r.key==='retryCapMs')?.source,'default');
  assert.equal(resolved.rows.length,runtimeKeys.length);
  assert.equal(new Set(runtimeKeys.map(k=>runtimeSchema[k].env)).size,runtimeKeys.length);
  assert.ok(!JSON.stringify(resolved).includes('SECRET'));
  assert.equal(env.YOUR_GEAR_MAX_RETRIES,'0');
  assert.equal(resolved.env.YOUR_GEAR_API_KEY,undefined);
  const bad=resolveRuntimePreferences(values,{YOUR_GEAR_TIMEOUT_MS:'PRIVATE_BAD'});
  assert.equal(bad.rows.find(r=>r.key==='timeoutMs')?.status,'invalid');
  assert.ok(!JSON.stringify(bad.rows).includes('PRIVATE_BAD'));
  assert.throws(()=>readDeadlineMs(bad.env.YOUR_GEAR_TIMEOUT_MS),/YOUR_GEAR_TIMEOUT_MS/);
});
test('schema rejects secrets, unknown options, invalid types and retry conflicts',()=>{
  for(const values of [{apiKey:'secret'},{authMode:'api-key'},{constructor:1},{maxRetries:6},{maxRetries:'2'},{telemetry:'true'},{timeoutMs:0},{tuiTitle:'bad\nline'},{retryBaseMs:6000},{telemetryMaxRuns:65}]){
    assert.throws(()=>parseRuntimeFile(JSON.stringify({schema:1,values})));
  }
  assert.throws(()=>parseRuntimeFile('{"schema":2,"values":{}}'));
  assert.throws(()=>parseRuntimeFile('{"schema":1,"values":{"__proto__":{}}}'));
  assert.throws(()=>parseRuntimeFile('{"schema":1,"values":{},"extra":true}'));
  const file=editRuntimeFile({schema:1,values:{}},'maxRetries','2');
  assert.deepEqual(file.values,{maxRetries:2});
  assert.deepEqual(editRuntimeFile(file,'maxRetries','--inherit').values,{});
  assert.throws(()=>editRuntimeFile(file,'maxRetries','02'));
});
test('doctor and runtime share user preferences; project cannot supply them',async t=>{
  const f=fixture(t);
  mkdirSync(join(f.cwd,'.your-gear'));
  writeFileSync(join(f.cwd,'.your-gear','runtime.json'),'{"schema":1,"values":{"telemetry":true,"maxRetries":5}}');
  assert.equal(resolveRuntime(f.agentDir,{}).rows.find(r=>r.key==='maxRetries')?.value,0);
  const result=await runDeveloperCommand(['config','runtime','maxRetries','3'],f.ports);
  assert.equal(result.exitCode,0);
  assert.deepEqual(JSON.parse(readFileSync(f.path,'utf8')),{schema:1,values:{maxRetries:3}});
  const report=await diagnose({...f.ports,env:{YOUR_GEAR_MAX_RETRIES:'1'}},f.ports.signal);
  assert.equal(report.runtime?.find(r=>r.key==='maxRetries')?.value,1);
  assert.equal(readOperationLimits(resolveRuntime(f.agentDir,{}).env).maxRetries,3);
  await runDeveloperCommand(['config','runtime','maxRetries','--inherit'],f.ports);
  assert.deepEqual(JSON.parse(readFileSync(f.path,'utf8')).values,{});
});
test('edits require approval and detect concurrent modification; malformed file is not overwritten',async t=>{
  const f=fixture(t);
  const rejected=await runDeveloperCommand(['config','runtime','telemetry','true'],{...f.ports,approve:async()=>false});
  assert.equal(rejected.exitCode,1);assert.equal(existsSync(f.path),false);
  await assert.rejects(runDeveloperCommand(['config','runtime','telemetry','true'],{...f.ports,interactive:false}),/terminal interactiva/);
  await runDeveloperCommand(['config','runtime','telemetry','true'],f.ports);
  await assert.rejects(runDeveloperCommand(['config','runtime','telemetry','false'],{...f.ports,approve:async()=>{writeFileSync(f.path,'{"schema":1,"values":{"maxRetries":1}}');return true;}}),/modificada/);
  assert.deepEqual(JSON.parse(readFileSync(f.path,'utf8')).values,{maxRetries:1});
  writeFileSync(f.path,'{"schema":1,"values":{"apiKey":"SECRET"}}');
  const report=await diagnose(f.ports,f.ports.signal);
  assert.equal(report.checks.find(r=>r.id==='runtime-settings')?.status,'error');
  assert.ok(!JSON.stringify(report).includes('SECRET'));
  await assert.rejects(runDeveloperCommand(['config','runtime','maxRetries','2'],f.ports));
  assert.match(readFileSync(f.path,'utf8'),/SECRET/);
});
test('model provenance agrees with runtime precedence',()=>{
  const user={model:'user',agents:{planner:{model:'user-role'}}};
  const project={model:'project'};
  const role=resolveModelPreference('planner',{},user,project);
  assert.deepEqual(role,{value:'user-role',source:'user-role'});
  assert.equal(readConfiguration(['x'],{},user,'planner').modelId,role.value);
  assert.deepEqual(resolveModelPreference('planner',{YOUR_GEAR_MODEL:'global',YOUR_GEAR_PLANNER_MODEL:'role'},user,project),{value:'role',source:'environment-role'});
  assert.deepEqual(resolveModelPreference('default',{},user,project),{value:'project',source:'project'});
});
