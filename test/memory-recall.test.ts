import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { recallForPlanning, parseRecallArgs, assertRecallScope, assertRecallSnapshot } from '../src/memory/recall.ts';
import type { MemoryEntry, MemoryProvider } from '../src/memory/provider.ts';
import { createYtkProvider } from '../src/memory/ytk.ts';
import { createWorkflowJournal, inspectWorkflow } from '../src/workflow-journal.ts';
import {composeSystemPrompt,directMemoryInput,selectMemoryOffers} from '../src/capability-composition.ts';
import {memoryWorkspaceKey} from '../src/connectors/policy.ts';
import { generatePlan, PLANNER_SYSTEM_PROMPT,type PlanDraft } from '../src/plan.ts';
import type { Assessment } from '../src/assessment.ts';

const row=(id:string,content='Use the existing interface',type='decision',subjectKey='tech:'+id):MemoryEntry=>({id,title:'Technical '+id,content,type,subjectKey});
function fixture(t:{after:(fn:()=>void)=>void}){
  const root=mkdtempSync(join(tmpdir(),'gear-recall-'));
  const cwd=join(root,'workspace'),agentDir=join(root,'user'),database=join(root,'memory.db');
  mkdirSync(cwd);mkdirSync(agentDir);writeFileSync(database,'fixture');
  const setConfig=(project='project-a',area='frontend')=>writeFileSync(join(agentDir,'memory.json'),JSON.stringify({workspaces:{[realpathSync(cwd)]:{provider:'ytk',command:process.execPath,project,database,area}}}));
  setConfig();
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  return {cwd,agentDir,setConfig,signal:new AbortController().signal};
}
function fake(candidates:MemoryEntry[],full=candidates){
  const calls:string[]=[];
  const forbidden=async():Promise<never>=>assert.fail('Recall must not write');
  const provider:MemoryProvider={
    check:async()=>{},list:forbidden,start:forbidden,save:forbidden,finish:forbidden,
    search:async q=>{calls.push('search:'+q);return candidates;},
    get:async id=>{calls.push('get:'+id);return full.find(r=>r.id===id)!;},
    close:async()=>{calls.push('close');},
  };
  return {calls,provider,connect:async()=>{calls.push('connect');return provider;}};
}
test('recall option is explicit, first, bounded and preserves remaining options',()=>{
  assert.deepEqual(parseRecallArgs(['--context','a.ts']),{rest:['--context','a.ts']});
  assert.deepEqual(parseRecallArgs(['--recall','retry rules','--context','a.ts','task']),{query:'retry rules',rest:['--context','a.ts','task']});
  for(const q of ['', ' x','x\n','--context','a'.repeat(501)])assert.throws(()=>parseRecallArgs(['--recall',q]),/consulta explícita/);
});
test('disabled or unconfigured provider never starts or asks',async t=>{
  const f=fixture(t),p=fake([]);
  const opts={...f,...p,ask:async()=>assert.fail('no approval required')};
  writeFileSync(join(f.agentDir,'connectors.json'),JSON.stringify({schema:1,memory:false}));
  assert.deepEqual(await recallForPlanning('query',opts),{status:'disabled'});
  rmSync(join(f.agentDir,'connectors.json'));rmSync(join(f.agentDir,'memory.json'));
  assert.deepEqual(await recallForPlanning('query',opts),{status:'not-configured'});
  assert.deepEqual(p.calls,[]);
});
test('lookup and disclosure are separate; exact IDs, no checkpoints or duplicate content, bounded payload',async t=>{
  const f=fixture(t);
  const p=fake([row('checkpoint','historical','summary','your-gear:workflow:id:plan'),row('a','truncated'),row('b','same'),row('c','oversized'),row('d','new'),row('e','third'),row('f','fourth')],
    [row('a','complete'),row('b','complete'),row('c','x'.repeat(2500)),row('d','new'),row('e','third'),row('f','fourth')]);
  let gates=0;
  const result=await recallForPlanning('retry rules',{...f,...p,ask:async preview=>{
    gates++;
    if(gates===1){assert.deepEqual(p.calls,[]);assert.match(preview,/retry rules/);}
    else {assert.equal(p.calls.at(-1),'close');assert.match(preview,/complete/);assert.doesNotMatch(preview,/truncated|checkpoint|oversized|fourth/);}
    return 's';
  }});
  assert.equal(gates,2);assert.equal(result.status,'approved');
  if(result.status!=='approved')assert.fail('not approved');
  assert.deepEqual(result.snapshot.entries.map(e=>e.id),['a','d','e']);
  assert.equal(result.snapshot.bytes,Buffer.byteLength(JSON.stringify(result.snapshot.entries)));
  assert.ok(result.snapshot.bytes<=6000);
  assert.ok(Object.isFrozen(result.snapshot.entries[0]));
  assertRecallSnapshot(result.snapshot);
  assertRecallScope(f,result.snapshot);
  f.setConfig('another-project');
  assert.throws(()=>assertRecallScope(f,result.snapshot),/alcance de memoria cambió/);
});
test('both approval rejections and config replacement prevent disclosure',async t=>{
  const f=fixture(t),p=fake([row('a')]);
  assert.deepEqual(await recallForPlanning('query',{...f,...p,ask:async()=> 'n'}),{status:'rejected'});
  assert.deepEqual(p.calls,[]);
  assert.deepEqual(await recallForPlanning('query',{...f,...p,ask:async()=>{f.setConfig('changed');return 's';}}),{status:'unavailable'});
  assert.deepEqual(p.calls,[]);
  let gates=0;
  assert.deepEqual(await recallForPlanning('query',{...f,...p,ask:async()=>++gates===1?'s':'n'}),{status:'rejected'});
  assert.equal(p.calls.at(-1),'close');
  gates=0;
  assert.deepEqual(await recallForPlanning('query',{...f,...p,ask:async()=>{if(++gates===2)f.setConfig('another');return 's';}}),{status:'unavailable'});
});
test('optional search failures degrade; cancellation is propagated and close uncertainty is not swallowed',async t=>{
  const f=fixture(t),p=fake([row('a')]);
  p.provider.search=async()=>{throw Error('PRIVATE');};
  assert.deepEqual(await recallForPlanning('query',{...f,...p,ask:async()=> 's'}),{status:'unavailable'});
  assert.equal(p.calls.at(-1),'close');
  const controller=new AbortController();
  p.provider.search=async()=>{controller.abort();return [];};
  await assert.rejects(recallForPlanning('query',{...f,...p,signal:controller.signal,ask:async()=> 's'}),/cancelada/);
  assert.equal(p.calls.at(-1),'close');
  let uncertain=0;
  p.provider.search=async()=>[];
  p.provider.close=async()=>{throw Error('private');};
  await assert.rejects(recallForPlanning('query',{...f,...p,ask:async()=> 's',onCleanupUncertain:()=>{uncertain++;}}),/cerrar el proveedor/);
  assert.equal(uncertain,1);
});
test('real adapter rejects foreign project, area, inactive or expired entries before disclosure',async t=>{
  const f=fixture(t);
  for(const override of [{projectId:'foreign'},{area:'backend'},{status:'archived'},{expiresAt:'2000-01-01T00:00:00Z'}]){
    let closed=0,gates=0;
    const provider=createYtkProvider({project:'project-a',area:'frontend'},async name=>{
      assert.equal(name,'memory_search');
      return {entries:[{...row('a'),projectId:'project-a',area:'frontend',status:'active',...override}]};
    },async()=>{},async()=>{closed++;});
    assert.deepEqual(await recallForPlanning('query',{...f,connect:async()=>provider,ask:async()=>{gates++;return 's';}}),{status:'unavailable'});
    assert.equal(gates,1);assert.equal(closed,1);
  }
});
test('approved recall reaches only planner input, changes input digest and is not file evidence',async t=>{
  const f=fixture(t),p=fake([row('a')]);
  const result=await recallForPlanning('query',{...f,...p,ask:async()=> 's'});
  if(result.status!=='approved')assert.fail('not approved');
  const assessment:Assessment={recommendedRoute:'task',source:'llm',confidence:'medium',reasons:['task'],affectedAreas:[],unknowns:[]};
  const draft:PlanDraft={objective:'task',scope:'scope',steps:['step'],acceptanceCriteria:['criterion'],risks:[],assumptions:[],unknowns:[]};
  const base=await generatePlan('task',assessment,async message=>{assert.equal(Object.hasOwn(JSON.parse(message),'memoryRecall'),false);return JSON.stringify(draft);});
  const withRecall=await generatePlan('task',assessment,async message=>{
    assert.deepEqual(JSON.parse(message).memoryRecall,result.snapshot.entries);
    assert.equal(Object.hasOwn(JSON.parse(message),'context'),false);
    return JSON.stringify(draft);
  },undefined,undefined,undefined,result.snapshot);
  assert.notEqual(withRecall.inputDigest,base.inputDigest);
  await assert.rejects(generatePlan('task',assessment,async()=>assert.fail('must not call model'),undefined,undefined,undefined,{...result.snapshot,digest:'0'.repeat(64)}),/Snapshot de memoria inválido/);
});
test('journal stores bounded recall provenance only at context review',t=>{
  const f=fixture(t),j=createWorkflowJournal(f.cwd,f.agentDir);
  const meta={kind:'memory-recall' as const,status:'approved' as const,count:1,bytes:120,digest:'a'.repeat(64),scopeDigest:'b'.repeat(64)};
  try{
    assert.throws(()=>j.record(meta),/Metadatos/);
    j.transition('classifying');j.transition('route-review');j.transition('context-review');
    assert.throws(()=>j.record({...meta,count:4}),/Metadatos/);
    assert.throws(()=>j.record({...meta,bytes:6001}),/Metadatos/);
    j.record(meta);
    assert.ok(inspectWorkflow(f.cwd,f.agentDir,j.id).events.some(e=>'metadata' in e&&e.metadata.kind==='memory-recall'));
  }finally{j.close();}
});

test('recall quality ranks full entries, excludes divergent subjects and emits only counters',async t=>{
  const f=fixture(t),p=fake([row('a','unrelated'),row('b','HTTP retry policy'),row('c','retry   HTTP policy'),
    row('d','use v1','decision','same-subject'),row('e','use v2','decision','same-subject'),
    {...row('f','HTTP retry policy details'),reviewAt:'2099-01-01T00:00:00Z'}]);
  const reports:unknown[]=[];
  const r=await recallForPlanning('HTTP retry policy',{...f,...p,ask:async()=> 's',onQuality:q=>reports.push(q)});
  if(r.status!=='approved')assert.fail('not approved');
  assert.deepEqual(r.snapshot.entries.map(e=>e.id),['b','c','f']);
  assert.equal(r.snapshot.entries[2].reviewAt,'2099-01-01T00:00:00Z');
  assert.deepEqual(reports,[{version:1,candidates:6,eligible:6,rejected:0,duplicates:0,conflicts:2,selected:3,budgetOmitted:1,zeroOverlap:0,dated:1}]);
  assert.doesNotMatch(JSON.stringify(reports),/HTTP|same-subject/);
  // Even a command-only registration change must invalidate the approved snapshot.
  const path=join(f.agentDir,'memory.json');
  const raw=JSON.parse(readFileSync(path,'utf8'));
  const replacement=join(f.agentDir,'different-bin');
  writeFileSync(replacement,'fixture');
  raw.workspaces[realpathSync(f.cwd)].command=replacement;
  writeFileSync(path,JSON.stringify(raw));
  assert.throws(()=>assertRecallScope(f,r.snapshot),/alcance de memoria cambió/);
});
test('date metadata on exact read remains in approved payload and expiry is rechecked',async t=>{
  const f=fixture(t),p=fake([{...row('a'),expiresAt:'2099-01-01T00:00:00Z'}]);
  const r=await recallForPlanning('query',{...f,...p,ask:async()=> 's'});
  if(r.status!=='approved')assert.fail('not approved');
  assert.equal(r.snapshot.entries[0].expiresAt,'2099-01-01T00:00:00Z');
  const entries=[{...r.snapshot.entries[0],expiresAt:'2000-01-01T00:00:00Z'}];
  const encoded=JSON.stringify(entries);
  assert.throws(()=>assertRecallSnapshot({...r.snapshot,entries,bytes:Buffer.byteLength(encoded),digest:createHash('sha256').update(encoded).digest('hex')}),/Entrada de recall inválida/);
});

test('bootstrap lists scoped candidates and ranks locally without sending task text to memory',async t=>{
  const f=fixture(t),p=fake([row('a','HTTP retry policy'),row('b','unrelated cache'),row('c','HTTP historical','summary','your-gear:workflow:id:plan')]);
  p.provider.list=async()=>{p.calls.push('list');return [row('a','HTTP retry policy'),row('b','unrelated cache'),row('c','HTTP historical','summary','your-gear:workflow:id:plan')];};
  p.provider.search=async()=>assert.fail('bootstrap must not send task to provider');
  assert.deepEqual(parseRecallArgs(['--bootstrap','--context','a.ts']),{bootstrap:true,rest:['--context','a.ts']});
  let gates=0;
  const r=await recallForPlanning('HTTP retry PRIVATE_TASK',{...f,...p,bootstrap:true,maxBytes:200,ask:async preview=>{
    gates++;assert.doesNotMatch(preview,/PRIVATE_TASK/);
    if(gates===1)assert.match(preview,/bootstrap-list/);
    else assert.doesNotMatch(preview,/unrelated cache|historical/);
    return 's';
  }});
  assert.equal(gates,2);
  if(r.status!=='approved')assert.fail('not approved');
  assert.deepEqual(r.snapshot.entries.map(e=>e.id),['a']);
  assert.ok(r.snapshot.bytes<=200);
  assert.deepEqual(p.calls,['connect','list','get:a','get:b','close']);
});
test('bootstrap with no matching evidence degrades without disclosure; exhausted budget never starts',async t=>{
  const f=fixture(t),p=fake([row('a','unrelated')]);
  p.provider.list=async()=>[row('a','unrelated')];
  let gates=0;
  assert.deepEqual(await recallForPlanning('HTTP retry',{...f,...p,bootstrap:true,ask:async()=>{gates++;return 's';}}),{status:'empty'});
  assert.equal(gates,1);
  const q=fake([]);
  assert.deepEqual(await recallForPlanning('HTTP retry',{...f,...q,bootstrap:true,maxBytes:0,ask:async()=>assert.fail('no gate')}),{status:'empty'});
  assert.deepEqual(q.calls,[]);
});
test('small remaining budget never truncates memory or sends unapproved data',async t=>{
  const f=fixture(t),p=fake([row('a','x'.repeat(1000))]);let gates=0;
  assert.deepEqual(await recallForPlanning('query',{...f,...p,maxBytes:100,ask:async()=>{gates++;return 's';}}),{status:'empty'});
  assert.equal(gates,1);
  assert.equal(p.calls.at(-1),'close');
});

test('effective offer matrix across direct, task, SDD and persisted sessions; no historical data in system prompt',async t=>{
  const f=fixture(t),p=fake([row('a','PRIVATE_HISTORY_MARKER retry')]);
  assert.deepEqual(selectMemoryOffers(f,'task',{interactive:true}),{bootstrap:false,checkpoints:false});
  const setPolicy=(extra:object)=>writeFileSync(join(f.agentDir,'connectors.json'),JSON.stringify({schema:1,memoryBootstrap:true,memoryCheckpoints:true,...extra}));
  setPolicy({});
  assert.deepEqual(selectMemoryOffers(f,'task',{interactive:true}),{bootstrap:true,checkpoints:true});
  assert.deepEqual(selectMemoryOffers(f,'sdd',{interactive:true}),{bootstrap:true,checkpoints:true});
  assert.deepEqual(selectMemoryOffers(f,'direct',{interactive:true}),{bootstrap:true,checkpoints:false});
  assert.deepEqual(selectMemoryOffers(f,'direct',{interactive:true,persisted:true}),{bootstrap:false,checkpoints:false});
  assert.deepEqual(selectMemoryOffers(f,'task',{interactive:false}),{bootstrap:false,checkpoints:false});
  assert.deepEqual(selectMemoryOffers(f,'task',{interactive:true,planningOnly:true,documentSelected:true}),{bootstrap:false,checkpoints:false});
  assert.equal(selectMemoryOffers(f,'task',{interactive:true,explicitRecall:true}).bootstrap,false);
  const result=await recallForPlanning('retry',{...f,...p,audience:'direct',ask:async()=> 's'});
  if(result.status!=='approved')assert.fail('not approved');
  const snapshot=result.snapshot;
  for(const role of ['planner','sdd-planner','direct'] as const){
    const system=composeSystemPrompt(PLANNER_SYSTEM_PROMPT,role,{recall:snapshot});
    assert.match(system,/memoryRecall/);assert.doesNotMatch(system,/PRIVATE_HISTORY_MARKER/);
    assert.doesNotMatch(composeSystemPrompt(PLANNER_SYSTEM_PROMPT,role),/memoryRecall|documentContext/);
  }
  for(const role of ['classifier','executor','verifier'] as const)assert.equal(composeSystemPrompt('BASE',role,{recall:snapshot}),'BASE');
  assert.equal(directMemoryInput('request',f), 'request');
  assert.deepEqual(JSON.parse(directMemoryInput('request',f,snapshot)),{request:'request',memoryRecall:snapshot.entries});
  setPolicy({memoryWorkspaces:{[memoryWorkspaceKey(f.cwd)]:false}});
  assert.deepEqual(selectMemoryOffers(f,'direct',{interactive:true}),{bootstrap:false,checkpoints:false});
  assert.throws(()=>directMemoryInput('request',f,snapshot),/alcance/);
  setPolicy({memory:false});assert.deepEqual(selectMemoryOffers(f,'sdd',{interactive:true}),{bootstrap:false,checkpoints:false});
  setPolicy({});assert.deepEqual(selectMemoryOffers(f,'sdd',{interactive:true}),{bootstrap:true,checkpoints:true});
});
