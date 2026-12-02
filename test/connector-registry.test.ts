import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectorEnabled, readConnectorPolicy, requireConnectorEnabled } from '../src/connectors/policy.ts';
import { listConnectors } from '../src/connectors/registry.ts';
import { readMcpServer } from '../src/connectors/mcp-config.ts';
import { readMemoryConfig } from '../src/memory/config.ts';
import { runMemoryCommand } from '../src/memory/commands.ts';

function fixture(t:{after:(fn:()=>void)=>void}) {
  const root=realpathSync(mkdtempSync(join(tmpdir(),'gear-connectors-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'workspace'),agentDir=join(root,'user'),database=join(root,'memory.sqlite'),marker=join(root,'started');
  mkdirSync(cwd);mkdirSync(agentDir);writeFileSync(database,'fixture');
  const put=(file:string,value:unknown)=>writeFileSync(join(agentDir,file),JSON.stringify(value));
  const server={command:process.execPath,args:['-e','require("node:fs").writeFileSync('+JSON.stringify(marker)+',"started")','PRIVATE_ARGUMENT'],tools:['effect']};
  const memory={provider:'ytk',command:process.execPath,database,project:'PRIVATE_PROJECT'};
  return {cwd,agentDir,marker,put,server,memory};
}

test('sin política conserva selección explícita; inventario no inicia conectores ni revela configuración',t=>{
  const f=fixture(t);
  assert.deepEqual(readConnectorPolicy(f.agentDir),{schema:1});
  assert.equal(listConnectors(f.cwd,f.agentDir).memory.status,'not-configured');
  assert.equal(listConnectors(f.cwd,f.agentDir).sdd.status,'selection-required');
  f.put('mcp.json',{fixture:f.server});
  f.put('memory.json',{workspaces:{[f.cwd]:f.memory}});
  const inventory=listConnectors(f.cwd,f.agentDir);
  assert.equal(inventory.checked,'configuration-only');
  assert.equal(inventory.memory.status,'configured');
  assert.deepEqual(inventory.mcp.servers,[{name:'fixture',status:'configured',toolCount:1}]);
  assert.deepEqual(readMcpServer(f.agentDir,'fixture'),{name:'fixture',...f.server});
  assert.equal(readMemoryConfig(f.cwd,f.agentDir)?.project,f.memory.project);
  assert.doesNotMatch(JSON.stringify(inventory),/PRIVATE_|command|database|args/);
  assert.equal(existsSync(f.marker),false);
});

test('denegación global prevalece sobre permiso individual y evita leer registros inválidos',async t=>{
  const f=fixture(t);
  f.put('connectors.json',{schema:1,memory:false,mcp:false,sdd:false,mcpServers:{fixture:true}});
  writeFileSync(join(f.agentDir,'mcp.json'),'{broken');
  writeFileSync(join(f.agentDir,'memory.json'),'{broken');
  const inventory=listConnectors(f.cwd,f.agentDir);
  assert.equal(inventory.memory.status,'disabled');
  assert.deepEqual(inventory.mcp,{status:'disabled',servers:[]});
  assert.equal(inventory.sdd.status,'disabled');
  assert.equal(readMemoryConfig(f.cwd,f.agentDir),undefined);
  assert.throws(()=>readMcpServer(f.agentDir,'fixture'),/deshabilitado/);
  assert.throws(()=>requireConnectorEnabled(f.agentDir,'sdd'),/deshabilitado/);
  const options={cwd:f.cwd,agentDir:f.agentDir,interactive:true,
    approve:async()=>assert.fail('must not ask'),connect:async()=>assert.fail('must not connect')};
  assert.deepEqual(await runMemoryCommand({kind:'status'},options),{status:'disabled'});
  await assert.rejects(runMemoryCommand({kind:'list'},options),/no configurada/);
  assert.equal(existsSync(f.marker),false);
});

test('desactivación por servidor MCP preserva otros y no los inicia',t=>{
  const f=fixture(t);
  f.put('connectors.json',{schema:1,mcpServers:{fixture:false}});
  f.put('mcp.json',{fixture:f.server,other:f.server});
  assert.throws(()=>readMcpServer(f.agentDir,'fixture'),/deshabilitado/);
  assert.equal(readMcpServer(f.agentDir,'other').name,'other');
  assert.deepEqual(listConnectors(f.cwd,f.agentDir).mcp.servers,[
    {name:'fixture',status:'disabled'},{name:'other',status:'configured',toolCount:1},
  ]);
  assert.equal(existsSync(f.marker),false);
});

test('configuración inválida falla cerrada sin copiar valores no confiables a errores',t=>{
  const f=fixture(t);
  for(const invalid of [null,[],{}, {schema:2},{schema:1,memory:'PRIVATE_SECRET'},
    {schema:1,mcpServers:{fixture:'yes'}},{schema:1,mcpServers:{bad__name:false}},
    {schema:1,command:'PRIVATE_SECRET'}]){
    f.put('connectors.json',invalid);
    assert.throws(()=>readConnectorPolicy(f.agentDir),/connectors.json inválido/);
    assert.throws(()=>requireConnectorEnabled(f.agentDir,'sdd'),/connectors.json inválido/);
    assert.throws(()=>listConnectors(f.cwd,f.agentDir),/connectors.json inválido/);
  }
  f.put('connectors.json',JSON.parse('{"schema":1,"mcpServers":{"constructor":false}}'));
  assert.equal(connectorEnabled(readConnectorPolicy(f.agentDir),'mcp','constructor'),false);
  assert.equal(connectorEnabled(readConnectorPolicy(f.agentDir),'mcp','other'),true);
});

test('configuración del proyecto no puede anular política ni registrar procesos',t=>{
  const f=fixture(t);
  f.put('connectors.json',{schema:1,memory:false,mcp:false});
  const local=join(f.cwd,'.your-gear');mkdirSync(local);
  writeFileSync(join(local,'connectors.json'),JSON.stringify({schema:1,memory:true,mcp:true}));
  writeFileSync(join(local,'mcp.json'),JSON.stringify({fixture:f.server}));
  writeFileSync(join(local,'memory.json'),JSON.stringify({workspaces:{[f.cwd]:f.memory}}));
  assert.equal(listConnectors(f.cwd,f.agentDir).memory.status,'disabled');
  assert.throws(()=>readMcpServer(f.agentDir,'fixture'),/deshabilitado/);
  f.put('connectors.json',{schema:1});
  assert.equal(listConnectors(f.cwd,f.agentDir).memory.status,'not-configured');
  assert.equal(listConnectors(f.cwd,f.agentDir).mcp.status,'not-configured');
});

test('inventario aísla registros inválidos y no afirma disponibilidad real',t=>{
  const f=fixture(t);
  f.put('memory.json',{workspaces:{[f.cwd]:{...f.memory,database:join(f.cwd,'missing.sqlite')}}});
  f.put('mcp.json',{fixture:f.server,bad:{command:'PRIVATE_ARGUMENT'},'PRIVATE_INVALID_NAME':f.server});
  const result=listConnectors(f.cwd,f.agentDir);
  assert.equal(result.memory.status,'invalid');
  assert.equal(result.mcp.status,'invalid');
  assert.deepEqual(result.mcp.servers,[{name:'bad',status:'invalid'},{name:'fixture',status:'configured',toolCount:1}]);
  assert.equal(result.sdd.status,'selection-required');
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_|available/);
});
