import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkflowJournal, inspectWorkflow } from '../src/workflow-journal.ts';
import { openWorkflowMemory, recoverFromMemory, listRecoveries } from '../src/memory/workflow-memory.ts';
import { versionPlan } from '../src/plan.ts';
import type { MemoryProvider } from '../src/memory/provider.ts';
import { probeCapability } from '../src/connectors/probe.ts';
import {memoryWorkspaceKey} from '../src/connectors/policy.ts';
import { runMemoryCommand } from '../src/memory/commands.ts';

function fixture(t: {after: (fn: () => void) => void}) {
  const root=realpathSync(mkdtempSync(join(tmpdir(),'gear-partial-')));
  const cwd=join(root,'workspace'), agentDir=join(root,'user'), database=join(root,'memory.sqlite');
  mkdirSync(cwd);mkdirSync(agentDir);writeFileSync(database,'fixture');
  const put=(file:string,value:unknown)=>writeFileSync(join(agentDir,file),JSON.stringify(value));
  const register=(project='fixture')=>put('memory.json',{workspaces:{[cwd]:{provider:'ytk',command:process.execPath,database,project}}});
  register();
  const journal=createWorkflowJournal(cwd,agentDir);
  t.after(()=>{journal.close();rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  for(const phase of ['classifying','route-review','context-review','planning','plan-review'] as const)journal.transition(phase);
  const plan=versionPlan({objective:'Fixture',scope:'retry.cjs',steps:['Inspect'],acceptanceCriteria:['Tests pass'],risks:[],assumptions:[],unknowns:[]});
  const warnings:string[]=[], controller=new AbortController();
  const options={cwd,agentDir,signal:controller.signal,ask:async()=> 's',warn:(message:string)=>{warnings.push(message);}};
  return {root,cwd,agentDir,put,register,journal,plan,warnings,controller,options};
}
function provider(overrides:Partial<MemoryProvider>={}):MemoryProvider{
  return {
    check:async()=>{},list:async()=>[],search:async()=>[],
    get:async()=>assert.fail('unexpected read'),start:async()=>({id:'session',entries:[]}),
    save:async()=>assert.fail('unexpected save'),finish:async()=>{},close:async()=>{},...overrides,
  };
}

test('optional checkpoint startup failure preserves local journal and workflow progression',async t=>{
  const f=fixture(t);
  let starts=0,closes=0;
  const memory=await openWorkflowMemory({...f.options,connect:async()=>provider({
    start:async()=>{starts++;throw new Error('PRIVATE_ERROR');},close:async()=>{closes++;},
  })},f.journal,f.plan,['retry.cjs']);
  assert.equal(memory,undefined);assert.equal(starts,1);assert.equal(closes,1);
  assert.match(f.warnings.join(''),/sin checkpoints/);
  assert.doesNotMatch(f.warnings.join(''),/PRIVATE_ERROR/);
  f.journal.transition('execution-review');f.journal.transition('executing');
  const record=inspectWorkflow(f.cwd,f.agentDir,f.journal.id);
  assert.equal(record.stage,'executing');
  assert.equal(record.events.some(e=>'metadata' in e&&e.metadata.kind==='memory-checkpoint'),false);
});

test('uncertain checkpoint write is never repeated or published; close coalesces',async t=>{
  const f=fixture(t);
  let saves=0,reads=0,finishes=0,closes=0;
  const memory=await openWorkflowMemory({...f.options,connect:async()=>provider({
    save:async()=>{saves++;return 'entry';},
    get:async()=>{reads++;throw new Error('uncertain readback');},
    finish:async()=>{finishes++;},close:async()=>{closes++;},
  })},f.journal,f.plan,['retry.cjs']);
  assert.ok(memory);
  await memory.checkpoint('plan','first');
  f.journal.transition('execution-review');f.journal.transition('executing');
  await memory.checkpoint('execution','second');
  await Promise.all([memory.close(),memory.close()]);
  assert.deepEqual([saves,reads,finishes,closes],[1,1,0,1]);
  assert.match(f.warnings.join(''),/No se reintenta/);
  assert.equal(inspectWorkflow(f.cwd,f.agentDir,f.journal.id).events.some(e=>'metadata' in e&&e.metadata.kind==='memory-checkpoint'),false);
});

test('checkpoint after closing is ignored and normal finish runs once',async t=>{
  const f=fixture(t);
  let finishes=0,closes=0,saves=0;
  const memory=await openWorkflowMemory({...f.options,connect:async()=>provider({
    save:async()=>{saves++;return 'late';},
    finish:async()=>{finishes++;},close:async()=>{closes++;},
  })},f.journal,f.plan,['retry.cjs']);
  assert.ok(memory);
  const closing=memory.close();
  await memory.checkpoint('plan','late');
  await Promise.all([closing,memory.close()]);
  assert.deepEqual([finishes,closes,saves],[1,1,0]);
});

test('policy or registry changes during approval prevent both optional and required memory connections',async t=>{
  const f=fixture(t);
  const connect=async()=>assert.fail('must not connect');
  const memory=await openWorkflowMemory({...f.options,connect,ask:async()=>{
    f.put('connectors.json',{schema:1,memory:false});return 's';
  }},f.journal,f.plan,['retry.cjs']);
  assert.equal(memory,undefined);
  f.put('connectors.json',{schema:1});
  await assert.rejects(recoverFromMemory({...f.options,connect,ask:async()=>{
    f.register('different');return 's';
  }},f.journal.id,[]),/cambió durante la aprobación/);
  const candidates=await listRecoveries({...f.options,connect,ask:async()=>assert.fail('no checkpoint')});
  assert.ok(candidates.some(row=>typeof row==='object'&&row!==null&&'id' in row&&row.id===f.journal.id));
});

test('optional probe failure and cleanup failure do not affect another selected connector',async t=>{
  const f=fixture(t);
  f.put('mcp.json',{fixture:{command:process.execPath,args:[],tools:['search']}});
  const ports={interactive:true,signal:f.controller.signal,approve:async()=>true};
  const memory=await probeCapability(f,{kind:'memory',requirement:'optional'},{...ports,
    connectMemory:async()=>provider({close:async()=>{throw new Error('PRIVATE_CLEANUP');}}),
  });
  assert.equal(memory.outcome,'degraded');
  assert.equal(memory.status,'unavailable');
  assert.equal(memory.phases.at(-1),'close-failed');
  assert.doesNotMatch(JSON.stringify(memory),/PRIVATE_CLEANUP/);
  const mcp=await probeCapability(f,{kind:'mcp',name:'fixture',requirement:'required'},{...ports,
    probeMcp:async(_server,_cwd,_signal,observe)=>{observe('starting');observe('ready');observe('closing');observe('closed');},
  });
  assert.equal(mcp.status,'available');
});

test('MCP disabled during approval yields fresh blocked resolution, no startup',async t=>{
  const f=fixture(t);
  f.put('mcp.json',{fixture:{command:process.execPath,args:[],tools:['search']}});
  const result=await probeCapability(f,{kind:'mcp',name:'fixture',requirement:'required'},{
    interactive:true,signal:f.controller.signal,approve:async()=>{f.put('connectors.json',{schema:1,mcp:false});return true;},
    probeMcp:async()=>assert.fail('must not start'),
  });
  assert.equal(result.status,'not-eligible');assert.equal(result.resolution.status,'disabled');
  assert.equal(result.checked,'not-started');assert.equal(result.outcome,'blocked');
});

test('memory command cancellation after connection closes without querying',async t=>{
  const f=fixture(t);
  let closes=0;
  await assert.rejects(runMemoryCommand({kind:'list'},{cwd:f.cwd,agentDir:f.agentDir,
    interactive:true,signal:f.controller.signal,approve:async()=>true,
    connect:async()=>{f.controller.abort();return provider({
      list:async()=>assert.fail('must not query'),close:async()=>{closes++;},
    });},
  }),/cancelada/);
  assert.equal(closes,1);
});

test('workspace suspension during approval prevents startup; during checkpoint stops further readback and closes',async t=>{
  const f=fixture(t);
  const deny=()=>f.put('connectors.json',{schema:1,memoryWorkspaces:{[memoryWorkspaceKey(f.cwd)]:false}});
  assert.equal(await openWorkflowMemory({...f.options,ask:async()=>{deny();return 's';},connect:async()=>assert.fail('must not connect')},f.journal,f.plan,['retry.cjs']),undefined);
  f.put('connectors.json',{schema:1});
  let saves=0,reads=0,finishes=0,closes=0;
  const memory=await openWorkflowMemory({...f.options,connect:async()=>provider({
    save:async()=>{saves++;deny();return 'entry';},
    get:async()=>{reads++;return assert.fail('revoked');},
    finish:async()=>{finishes++;},close:async()=>{closes++;}
  })},f.journal,f.plan,['retry.cjs']);
  assert.ok(memory);
  await memory.checkpoint('plan','revoked during write');
  await memory.checkpoint('plan','must not replay');
  await memory.close();
  assert.deepEqual([saves,reads,finishes,closes],[1,0,0,1]);
  assert.equal(inspectWorkflow(f.cwd,f.agentDir,f.journal.id).events.some(e=>'metadata' in e&&e.metadata.kind==='memory-checkpoint'),false);
});
