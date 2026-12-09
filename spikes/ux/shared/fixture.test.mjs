import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createFixture} from './fixture.mjs';
const immediate=async()=>{};
test('same fixture: plan requires explicit approval before executor',async()=>{
  const fixture=createFixture({pause:immediate}),events=[];
  assert.equal(await fixture.submit('demo',e=>events.push(e),async()=>false),'rejected');
  assert.equal(events.some(e=>e.kind==='chunk'),false);
  assert.equal(await fixture.submit('demo',e=>events.push(e),async()=>true),'completed');
  assert.equal(events.filter(e=>e.kind==='chunk').length,24);
  assert.equal(events.filter(e=>e.kind==='result').length,2);
});
test('single owner, cancellation during approval, late response ignored',async()=>{
  const fixture=createFixture({pause:immediate}),events=[];
  let resolveApproval,entered;
  const ready=new Promise(r=>entered=r);
  const pending=fixture.submit('demo',e=>events.push(e),()=>new Promise(r=>{resolveApproval=r;entered();}));
  await ready;
  assert.equal(await fixture.submit('second',()=>{},async()=>true),'busy');
  fixture.cancel();
  assert.equal(await pending,'cancelled');
  resolveApproval(true);
  await immediate();
  assert.equal(events.some(e=>e.kind==='chunk'),false);
  assert.equal(fixture.busy,false);
});
test('cancel streaming stops later chunks and releases owner',async()=>{
  const fixture=createFixture({pause:immediate}),events=[];
  assert.equal(await fixture.submit('demo',e=>{events.push(e);if(e.kind==='chunk')fixture.cancel();},async()=>true),'cancelled');
  assert.equal(events.filter(e=>e.kind==='chunk').length,1);
  assert.equal(fixture.busy,false);
});
