import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,writeFileSync,linkSync,rmSync,realpathSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {configurationSchema} from '../src/configuration/catalog.ts';
import {runtimeKeys,runtimeSchema} from '../src/configuration/runtime-settings.ts';
import {readSettings,readSettingsSources} from '../src/config.ts';
import {readConfigSnapshot} from '../src/configuration/file.ts';
import {listConnectors} from '../src/connectors/registry.ts';
import {resolveCapability} from '../src/connectors/capabilities.ts';
import {runDeveloperCommand} from '../src/developer/commands.ts';
import {diagnose} from '../src/developer/doctor.ts';

test('schema is static, unique and covers all runtime options, model roles and registries',()=>{
  const schema=configurationSchema(),entries=schema.entries;
  assert.equal(new Set(entries.map(e=>e.id)).size,entries.length);
  for(const key of runtimeKeys){
    const row=entries.find(e=>e.id==='runtime.'+key);
    assert.equal(row?.env,runtimeSchema[key].env);
    assert.equal(row?.default,runtimeSchema[key].default);
    assert.equal(row?.scope,'user');
  }
  for(const name of ['YOUR_GEAR_PROVIDER','YOUR_GEAR_MODEL','YOUR_GEAR_CLASSIFIER_MODEL','YOUR_GEAR_PLANNER_MODEL','YOUR_GEAR_EXECUTOR_MODEL','YOUR_GEAR_VERIFIER_MODEL','YOUR_GEAR_AUTH_MODE','YOUR_GEAR_API_KEY','NO_COLOR','TERM','PI_TUI_WRITE_LOG'])
    assert.ok(entries.some(e=>e.env===name),name);
  assert.equal(entries.find(e=>e.id==='auth.apiKey')?.sensitivity,'secret');
  assert.equal(entries.find(e=>e.id==='connector.rag')?.default,false);
  for(const id of ['registry.memory','registry.mcp','registry.rag','execution.sdd','execution.memory'])assert.ok(entries.some(e=>e.id===id),id);
});
test('runtime and doctor read the same bounded sources; catalog remains available for repair',async t=>{
  const root=mkdtempSync(join(tmpdir(),'gear-config-catalog-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'project'),agentDir=join(root,'user');
  mkdirSync(join(cwd,'.your-gear'),{recursive:true});mkdirSync(agentDir);
  const config=join(agentDir,'config.json');
  writeFileSync(config,'{"model":"user"}');
  writeFileSync(join(cwd,'.your-gear','config.json'),'{"agents":{"planner":{"model":"plan"}}}');
  assert.equal(readSettingsSources(cwd,agentDir).userPresent,true);
  assert.equal(readSettings(cwd,agentDir).agents?.planner?.model,'plan');
  linkSync(config,join(root,'alias'));
  assert.throws(()=>readSettings(cwd,agentDir),/No se pudo leer/);
  const ports={cwd,agentDir,env:{YOUR_GEAR_API_KEY:'PRIVATE_SCHEMA_KEY'},interactive:false,signal:new AbortController().signal,ask:async()=>'',approve:async()=>assert.fail('no approval')};
  const report=await diagnose(ports,ports.signal);
  assert.equal(report.checks.find(c=>c.id==='settings')?.status,'error');
  const schema=await runDeveloperCommand(['config','schema'],ports);
  assert.equal(schema.exitCode,0);
  assert.doesNotMatch(JSON.stringify(schema.output),/PRIVATE_SCHEMA_KEY/);
  assert.equal(readFileSync(config,'utf8'),'{"model":"user"}');
});
test('unsafe and oversized registry is not consumed, global deny does not read it',t=>{
  const root=mkdtempSync(join(tmpdir(),'gear-config-registry-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'project'),agentDir=join(root,'user');mkdirSync(cwd);mkdirSync(agentDir);
  const database=join(root,'db');writeFileSync(database,'fixture');
  const memory=join(agentDir,'memory.json');
  writeFileSync(memory,JSON.stringify({workspaces:{[realpathSync(cwd)]:{provider:'ytk',command:process.execPath,database,project:'fixture'}}}));
  assert.equal(listConnectors(cwd,agentDir).memory.status,'configured');
  linkSync(memory,join(root,'alias'));
  assert.equal(resolveCapability({cwd,agentDir},{kind:'memory',requirement:'optional'}).status,'invalid-registration');
  assert.equal(listConnectors(cwd,agentDir).memory.status,'invalid');
  writeFileSync(join(agentDir,'connectors.json'),'{"schema":1,"memory":false}');
  assert.equal(listConnectors(cwd,agentDir).memory.status,'disabled');
  assert.equal(resolveCapability({cwd,agentDir},{kind:'memory',requirement:'optional'}).status,'disabled');
  writeFileSync(join(agentDir,'mcp.json'),' '.repeat(256*1024+1));
  assert.throws(()=>readConfigSnapshot(agentDir,'mcp.json'),/insegura/);
  assert.equal(listConnectors(cwd,agentDir).mcp.status,'invalid');
  writeFileSync(join(agentDir,'rag.json'),Buffer.from([0xff]));
  assert.throws(()=>readConfigSnapshot(agentDir,'rag.json'),/insegura/);
});
