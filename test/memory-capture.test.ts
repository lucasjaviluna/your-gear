import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { captureMemory,parseCapture } from '../src/memory/capture.ts';
import type { MemoryDraft,MemoryProvider } from '../src/memory/provider.ts';

const note=parseCapture(['decision','Retry policy','Use bounded retries for transient errors.']);
function fixture(t:{after:(fn:()=>void)=>void}){
  const root=mkdtempSync(join(tmpdir(),'gear-capture-'));
  const cwd=join(root,'workspace'),agentDir=join(root,'agent'),database=join(root,'db');
  mkdirSync(cwd);mkdirSync(agentDir);writeFileSync(database,'fixture');
  const setConfig=(project='a',db=database)=>writeFileSync(join(agentDir,'memory.json'),JSON.stringify({workspaces:{[realpathSync(cwd)]:{provider:'ytk',command:process.execPath,project,database:db}}}));
  setConfig();
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  return {cwd,agentDir,setConfig,interactive:true,signal:new AbortController().signal};
}
function fake(){
  const calls:string[]=[];
  let saved:MemoryDraft|undefined;
  const provider:MemoryProvider={
    check:async()=>{},list:async()=>assert.fail('no list'),search:async()=>assert.fail('no search'),
    start:async()=>{calls.push('start');return {id:'session',entries:[]};},
    save:async(id,draft)=>{assert.equal(id,'session');calls.push('save');saved={...draft};return 'entry';},
    get:async(id)=>{calls.push('get');return {id,...saved!};},
    finish:async(id,summary)=>{assert.equal(id,'session');assert.equal(summary,undefined);calls.push('finish');},
    close:async()=>{calls.push('close');},
  };
  return {calls,provider,connect:async()=>{calls.push('connect');return provider;},saved:()=>saved};
}
test('capture validates explicit note, bounded payload and reserved types',()=>{
  assert.ok(Object.isFrozen(note));
  for(const args of [['summary','title','content'],['decision','title',''],['decision','title','é'.repeat(901)],['pattern','title\nx','x'],['pattern','title','\u001b[31m'],['decision','title','x','extra']])
    assert.throws(()=>parseCapture(args),/memory capture/);
});
test('capture approves exact scope and content then verifies readback; no model or automatic extraction',async t=>{
  const f=fixture(t),p=fake();let gates=0;
  const r=await captureMemory(note,{...f,...p,approve:async description=>{
    assert.deepEqual(p.calls,[]);
    if(++gates===1)assert.match(description,/"project": "a"/);
    else {assert.match(description,/Retry policy/);assert.match(description,/your-gear:curated:/);}
    return true;
  }});
  assert.equal(gates,2);assert.deepEqual(r,{status:'stored',id:'entry'});
  assert.deepEqual(p.calls,['connect','start','save','get','finish','close']);
  assert.match(p.saved()!.subjectKey,/^your-gear:curated:[a-f0-9-]+$/);
  assert.equal(p.saved()!.content,note.content);
});
test('rejection, scope changes, disabled policy and noninteractive execution do not start provider',async t=>{
  const f=fixture(t),p=fake();
  assert.deepEqual(await captureMemory(note,{...f,...p,approve:async()=>false}),{status:'rejected'});
  let gates=0;
  assert.deepEqual(await captureMemory(note,{...f,...p,approve:async()=>++gates===1}),{status:'rejected'});
  await assert.rejects(captureMemory(note,{...f,...p,approve:async()=>{f.setConfig('b');return true;}}),/configuración de memoria cambió/);
  await assert.rejects(captureMemory(note,{...f,...p,interactive:false,approve:async()=>assert.fail()}),/terminal interactiva/);
  writeFileSync(join(f.agentDir,'connectors.json'),JSON.stringify({schema:1,memory:false}));
  await assert.rejects(captureMemory(note,{...f,...p,approve:async()=>assert.fail()}),/deshabilitada/);
  assert.deepEqual(p.calls,[]);
});
test('readback mismatch and failed finish preserve uncertainty without retry',async t=>{
  const f=fixture(t),p=fake();let uncertain=0;
  p.provider.get=async()=>({id:'entry',type:'decision',title:'different',content:'different'});
  await assert.rejects(captureMemory(note,{...f,...p,approve:async()=>true,onUncertain:()=>uncertain++}),/Guardado de memoria incierto/);
  assert.deepEqual(p.calls,['connect','start','save','close']);assert.equal(uncertain,1);
  const q=fake();q.provider.finish=async()=>{throw new Error('failed');};
  await assert.rejects(captureMemory(note,{...f,...q,approve:async()=>true,onUncertain:()=>uncertain++}),/Nota confirmada/);
  assert.deepEqual(q.calls,['connect','start','save','get','close']);assert.equal(uncertain,2);
});
test('cancellation before write stops capture and uncertain startup retains lock signal',async t=>{
  const f=fixture(t),p=fake(),controller=new AbortController();let uncertain=0;
  p.provider.start=async()=>{p.calls.push('start');controller.abort();return {id:'s',entries:[]};};
  await assert.rejects(captureMemory(note,{...f,...p,signal:controller.signal,approve:async()=>true,onUncertain:()=>uncertain++}),/cancelada/);
  assert.deepEqual(p.calls,['connect','start','close']);assert.equal(uncertain,1);
});
