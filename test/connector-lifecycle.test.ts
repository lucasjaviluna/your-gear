import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boundedConnector, closeOnce, withConnectorLifecycle, type ConnectorPhase } from '../src/connectors/lifecycle.ts';
import { probeCapability } from '../src/connectors/probe.ts';
import type { MemoryProvider } from '../src/memory/provider.ts';

function fixture(t: {after: (fn: () => void) => void}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gear-probe-')));
  t.after(() => rmSync(root, {recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const cwd = join(root,'workspace'), agentDir = join(root,'user');
  mkdirSync(cwd); mkdirSync(agentDir);
  const script = join(root,'openspec.js'), db = join(root,'db.sqlite');
  writeFileSync(script,''); writeFileSync(db,'fixture');
  const put = (file:string,value:unknown) => writeFileSync(join(agentDir,file),JSON.stringify(value));
  put('memory.json',{workspaces:{[cwd]:{provider:'ytk',command:process.execPath,database:db,project:'PRIVATE_PROJECT'}}});
  put('mcp.json',{fixture:{command:process.execPath,args:['PRIVATE_ARG'],tools:['search']}});
  const controller = new AbortController();
  return {root,cwd,agentDir,script,put,controller,ports:{interactive:true,signal:controller.signal,approve:async()=>true}};
}
const memory = {kind:'memory',requirement:'required'} as const;
const mcp = {kind:'mcp',name:'fixture',requirement:'required'} as const;

test('lifecycle closes even after startup failure and preserves primary error',async()=>{
  const phases:ConnectorPhase[]=[];
  await assert.rejects(withConnectorLifecycle({
    start:async()=>{throw new Error('primary');},
    run:async()=>assert.fail('must not run'),
    close:async()=>{throw new Error('cleanup');},
    observe:phase=>phases.push(phase),
  }),/primary/);
  assert.deepEqual(phases,['starting','failed','closing','close-failed']);
});

test('lifecycle reports cancellation, closes, and never uses cancelled startup',async()=>{
  const controller=new AbortController(), phases:ConnectorPhase[]=[];
  await assert.rejects(withConnectorLifecycle({
    signal:controller.signal,start:async()=>{controller.abort();},
    run:async()=>assert.fail('must not run'),close:async()=>{},observe:phase=>phases.push(phase),
  }),/cancelada/);
  assert.deepEqual(phases,['starting','cancelled','closing','closed']);
  await assert.rejects(boundedConnector(Promise.reject(new Error('late SDK error')),controller.signal));
});

test('close is coalesced even on failure; successful work with failed cleanup fails',async()=>{
  let closes=0;
  const close=closeOnce(async()=>{closes++;throw new Error('cleanup');});
  const first=close(),second=close();
  assert.equal(first,second);
  await assert.rejects(first,/cleanup/);
  await assert.rejects(close(),/cleanup/);
  assert.equal(closes,1);
  await assert.rejects(withConnectorLifecycle({start:async()=>{},run:async()=>42,close}),/cleanup/);
  assert.equal(closes,1);
});

test('disabled, headless and rejected probes never connect',async t=>{
  const f=fixture(t);
  const probeMcp=async()=>assert.fail('must not connect');
  const approve=async()=>assert.fail('must not approve');
  f.put('connectors.json',{schema:1,mcp:false});
  assert.equal((await probeCapability(f,mcp,{...f.ports,approve,probeMcp})).status,'not-eligible');
  f.put('connectors.json',{schema:1});
  assert.equal((await probeCapability(f,mcp,{...f.ports,interactive:false,approve,probeMcp})).status,'interactive-required');
  const rejected=await probeCapability(f,mcp,{...f.ports,approve:async()=>false,probeMcp});
  assert.equal(rejected.status,'denied');
  assert.equal(rejected.outcome,'blocked');
});

test('policy edits during approval invalidate selection',async t=>{
  const f=fixture(t);
  const result=await probeCapability(f,memory,{...f.ports,approve:async()=>{
    f.put('connectors.json',{schema:1,memory:false}); return true;
  },connectMemory:async()=>assert.fail('must not connect')});
  assert.equal(result.status,'not-eligible');
  assert.equal(result.outcome,'blocked');
});

test('memory probe checks and closes but never reads or writes memories',async t=>{
  const f=fixture(t), events:string[]=[];
  const provider:MemoryProvider={
    check:async()=>{events.push('check');},
    close:async()=>{events.push('close');},
    list:async()=>assert.fail('must not list'),
    search:async()=>assert.fail('must not search'),
    get:async()=>assert.fail('must not get'),
    start:async()=>assert.fail('must not start session'),
    save:async()=>assert.fail('must not save'),
    finish:async()=>assert.fail('must not finish session'),
  };
  const result=await probeCapability(f,memory,{...f.ports,connectMemory:async()=>provider});
  assert.equal(result.status,'available');
  assert.deepEqual(events,['check','close']);
  assert.deepEqual(result.phases,['starting','ready','closing','closed']);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE_PROJECT|db\.sqlite/);
  const failed=await probeCapability(f,{...memory,requirement:'optional'},{...f.ports,connectMemory:async()=>{throw new Error('PRIVATE_FAILURE');}});
  assert.equal(failed.status,'unavailable');
  assert.equal(failed.outcome,'degraded');
  assert.deepEqual(failed.phases,['starting','failed','closing','cleanup-uncertain']);
  assert.doesNotMatch(JSON.stringify(failed),/PRIVATE_FAILURE/);
});

test('SDD reuses inspection approval; availability is separate from change validity',async t=>{
  const f=fixture(t);
  const selection={kind:'sdd',requirement:'required',script:f.script,change:'add-retry'} as const;
  const result=await probeCapability(f,selection,{...f.ports,inspectSdd:async options=>{
    assert.equal(await options.approve('exact commands'),true);
    return {defaultSchema:true,structurallyValid:false,planningComplete:false};
  }});
  assert.equal(result.status,'available');
  assert.deepEqual(result.detail,{defaultSchema:true,structurallyValid:false,planningComplete:false});
  assert.deepEqual(result.phases,['starting','ready']);
  const denied=await probeCapability(f,selection,{...f.ports,approve:async()=>false,inspectSdd:async options=>{
    if(!await options.approve('exact commands'))throw new Error('denied');
    return assert.fail('must not inspect');
  }});
  assert.equal(denied.status,'denied');
});

test('MCP real stdio probe negotiates tools and never calls a tool',async t=>{
  const f=fixture(t), marker=join(f.root,'tool-called'), server=join(f.root,'server.cjs');
  writeFileSync(server,`
    const fs=require('node:fs');
    const rl=require('node:readline').createInterface({input:process.stdin});
    rl.on('line',line=>{
      const req=JSON.parse(line);
      if(req.method==='tools/call')fs.writeFileSync(process.argv[2],'called');
      if(req.id===undefined)return;
      let result={};
      if(req.method==='initialize')result={protocolVersion:req.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1.0.0'}};
      if(req.method==='tools/list')result={tools:[{name:'search',description:'fixture',inputSchema:{type:'object'}}]};
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:req.id,result})+'\\n');
    });
  `);
  f.put('mcp.json',{fixture:{command:process.execPath,args:[server,marker],tools:['search']}});
  const result=await probeCapability(f,mcp,f.ports);
  assert.equal(result.status,'available');
  assert.deepEqual(result.phases,['starting','ready','closing','closed']);
  assert.equal(existsSync(marker),false);
  f.put('mcp.json',{fixture:{command:process.execPath,args:[server,marker],tools:['missing']}});
  const missing=await probeCapability(f,mcp,f.ports);
  assert.equal(missing.status,'unavailable');
  assert.deepEqual(missing.phases,['starting','failed','closing','closed']);
  assert.equal(existsSync(marker),false);
});
