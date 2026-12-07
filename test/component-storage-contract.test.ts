import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join,resolve} from 'node:path';
import {initializeStorage,parseStorageReport,storageArgs,type StorageSelection,type StorageIntent,type StorageStep} from '../src/components/storage-contract.ts';

const scope={project:'demo',database:resolve('fixture','memory.sqlite'),area:'engineering'};
const raw=(selection:StorageSelection,step:StorageStep,intent:StorageIntent)=>JSON.stringify({
  schema:1,operation:step==='doctor'?'storage-doctor':'init',
  status:step==='doctor'?'ready':step==='preview'?intent:intent==='create'?'created':'reused',
  projectId:selection.project,database:selection.database,...(selection.area?{area:selection.area}:{})
});

test('storage contract uses fixed arguments and exact approved scope',()=>{
  assert.deepEqual(storageArgs(scope,'confirm','create'),['init','--project','demo','--database',scope.database,'--area','engineering','--json','--confirm','--expect','create']);
  assert.deepEqual(storageArgs(scope,'doctor','reuse'),['storage-doctor','--project','demo','--database',scope.database,'--area','engineering','--json']);
  assert.equal(parseStorageReport(raw(scope,'preview','reuse'),scope,'preview','reuse').status,'reuse');
  for(const selection of [{...scope,database:'relative.sqlite'},{...scope,database:scope.database+'?mode=rw'},{...scope,project:'\nunsafe'},{...scope,area:''}])
    assert.throws(()=>storageArgs(selection,'preview','create'));
  const valid=JSON.parse(raw(scope,'confirm','create'));
  for(const value of [{...valid,schema:2},{...valid,projectId:'other'},{...valid,database:join(scope.database,'other')},{...valid,area:'other'},{...valid,status:'reused'},{...valid,operation:'storage-doctor'},{...valid,extra:true}])
    assert.throws(()=>parseStorageReport(JSON.stringify(value),scope,'confirm','create'));
  assert.throws(()=>parseStorageReport('x'.repeat(16385),scope,'confirm','create'));
});

test('two independent approvals, confirm matches preview and doctor precedes registry review',async()=>{
  for(const intent of ['create','reuse'] as const){
    const events:string[]=[],steps=['preview','confirm','doctor'] as const;
    let i=0;
    const result=await initializeStorage(scope,intent,{
      signal:new AbortController().signal,assertCurrent:()=>{},
      approve:async()=>{events.push('approve');return true;},
      run:async args=>{const step=steps[i++];events.push(step);assert.deepEqual(args,storageArgs(scope,step,intent));return raw(scope,step,intent);}
    });
    assert.deepEqual(events,['approve','preview','approve','confirm','doctor']);
    assert.equal(result.status,'ready-for-registry-review');
    if(result.status!=='ready-for-registry-review')assert.fail('unexpected rejection');
    assert.equal(result.registered,false);assert.equal(result.activated,false);
  }
});

test('rejection, changed intent, cancellation and stale scope stop subsequent calls',async()=>{
  for(const rejectAt of [1,2]){
    let approvals=0,runs=0;
    const result=await initializeStorage(scope,'reuse',{
      signal:new AbortController().signal,assertCurrent:()=>{},
      approve:async()=>++approvals!==rejectAt,
      run:async()=>{runs++;return raw(scope,'preview','reuse');}
    });
    assert.equal(result.status,'rejected');assert.equal(runs,rejectAt-1);
  }
  let runs=0;
  const base={signal:new AbortController().signal,assertCurrent:()=>{},approve:async()=>true};
  await assert.rejects(initializeStorage(scope,'reuse',{...base,run:async()=>{runs++;return raw(scope,'preview','create');}}));
  assert.equal(runs,1);
  const controller=new AbortController();runs=0;
  await assert.rejects(initializeStorage(scope,'create',{...base,signal:controller.signal,run:async()=>{runs++;controller.abort();return raw(scope,'preview','create');}}));
  assert.equal(runs,1);
  let stale=false;runs=0;
  await assert.rejects(initializeStorage(scope,'create',{...base,assertCurrent:()=>{if(stale)throw Error('stale');},run:async()=>{runs++;stale=true;return raw(scope,'preview','create');}}));
  assert.equal(runs,1);
});

test('failure after confirmed creation does not replay or claim registration',async()=>{
  let runs=0;
  await assert.rejects(initializeStorage(scope,'create',{
    signal:new AbortController().signal,assertCurrent:()=>{},approve:async()=>true,
    run:async()=>{runs++;if(runs===3)throw Error('doctor failed');return raw(scope,runs===1?'preview':'confirm','create');}
  }));
  assert.equal(runs,3);
});
