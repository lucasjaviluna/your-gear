import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createOperationBudget, readOperationLimits } from '../src/reliability/operation-budget.ts';
import { describeFailure, failureExitCode, GearFailure } from '../src/reliability/failure.ts';
import { startDeadline } from '../src/reliability/deadline.ts';
import { runToolFreeSession } from '../src/tool-free-agent.ts';
import { executeWithSession } from '../src/executor-agent.ts';

test('operation limits are opt-in, strict, bounded and not mutable through caller',async()=>{
  assert.deepEqual(readOperationLimits({}),{timeoutMs:undefined,maxAttempts:undefined});
  assert.deepEqual(readOperationLimits({YOUR_GEAR_OPERATION_TIMEOUT_MS:'100',YOUR_GEAR_MAX_MODEL_ATTEMPTS:'4'}),{timeoutMs:100,maxAttempts:4});
  for(const value of ['','0','-1','1e3',' 2','1.5','1001','PRIVATE']){
    assert.throws(()=>readOperationLimits({YOUR_GEAR_MAX_MODEL_ATTEMPTS:value}),error=>describeFailure(error).code==='invalid-configuration'&&!String(error).includes('PRIVATE'));
  }
  assert.throws(()=>readOperationLimits({YOUR_GEAR_OPERATION_TIMEOUT_MS:'86400001'}),/YOUR_GEAR_OPERATION_TIMEOUT_MS/);
  const limits={maxAttempts:1};
  const budget=createOperationBudget(new AbortController(),limits);
  limits.maxAttempts=10;
  assert.equal(await budget.run('direct',async()=>42),42);
  await assert.rejects(budget.run('direct',async()=>assert.fail('must not execute')),error=>describeFailure(error).code==='attempt-budget-exceeded');
});

test('shared budget counts roles and failed prompts, blocks next invocation without retries',async()=>{
  const controller=new AbortController(),events:string[]=[];
  const budget=createOperationBudget(controller,{maxAttempts:3},event=>events.push(event));
  await budget.run('classifier',async()=> 'PRIVATE_RESULT');
  await budget.run('planner',async()=>{});
  await assert.rejects(budget.run('executor',async()=>{throw new GearFailure('provider-error','PRIVATE_ERROR');}),/PRIVATE_ERROR/);
  assert.equal(controller.signal.aborted,false);
  await assert.rejects(budget.run('verifier',async()=>assert.fail('must not invoke')),error=>describeFailure(error,controller.signal).code==='attempt-budget-exceeded');
  assert.equal(failureExitCode(controller.signal),1);
  assert.deepEqual(budget.summary().counts,{direct:0,classifier:1,planner:1,executor:1,verifier:0});
  assert.equal(budget.summary().attempts,3);
  assert.match(events.join(''),/budget-exhausted/);
  assert.doesNotMatch(events.join(''),/PRIVATE_/);
});

test('operation timeout cancels root signal and waits for cooperative settlement',async()=>{
  const controller=new AbortController();
  const budget=createOperationBudget(controller,{timeoutMs:5});
  let finallyRan=false;
  await assert.rejects(budget.run('executor',async()=>{
    try{await delay(10000,undefined,{signal:controller.signal});}
    finally{finallyRan=true;}
  }),error=>describeFailure(error,controller.signal).code==='deadline-exceeded');
  assert.equal(finallyRan,true);
  assert.equal(failureExitCode(controller.signal),124);
  await assert.rejects(budget.run('verifier',async()=>assert.fail('must not start')));
  assert.equal(budget.summary().attempts,1);
});

test('global deadline or user cancellation wins first; completed timer is removed',async()=>{
  const root=new AbortController();
  const stop=startDeadline(root,5);
  try{
    const budget=createOperationBudget(root,{timeoutMs:1000});
    await assert.rejects(budget.run('direct',()=>delay(10000,undefined,{signal:root.signal})),error=>describeFailure(error,root.signal).code==='deadline-exceeded');
    assert.match(String(root.signal.reason),/Your Gear/);
  }finally{stop();}
  const user=new AbortController();
  const budget=createOperationBudget(user,{timeoutMs:1000});
  await assert.rejects(budget.run('direct',async()=>{user.abort();}),error=>describeFailure(error,user.signal).code==='cancelled');
  assert.equal(failureExitCode(user.signal),130);
  const done=new AbortController();
  const completed=createOperationBudget(done,{timeoutMs:5});
  await completed.run('direct',async()=>42);
  await delay(20);
  assert.equal(done.signal.aborted,false);
});

test('concurrent prompt is rejected without spending attempt or interrupting owner',async()=>{
  const controller=new AbortController(),budget=createOperationBudget(controller,{});
  let release!:()=>void;
  const first=budget.run('direct',()=>new Promise<void>(resolve=>{release=resolve;}));
  await assert.rejects(budget.run('planner',async()=>assert.fail('must not run')),/secuenciales/);
  release();await first;
  assert.equal(controller.signal.aborted,false);
  assert.equal(budget.summary().attempts,1);
});

function fakeSession(action:()=>Promise<void>){
  let prompts=0,disposals=0,aborts=0,unsubscribes=0;
  const session={
    agent:{state:{tools:[]}},
    subscribe:()=>()=>{unsubscribes++;},
    abort:async()=>{aborts++;},
    prompt:async()=>{prompts++;await action();},
    getLastAssistantText:()=> 'fixture response',
    dispose:()=>{disposals++;},
  };
  return {session:session as unknown as Parameters<typeof runToolFreeSession>[0],
    counts:()=>({prompts,disposals,aborts,unsubscribes})};
}

test('tool-free and executor sessions share budget; exhausted session is disposed without prompt',async()=>{
  const controller=new AbortController(),budget=createOperationBudget(controller,{maxAttempts:2});
  const classifier=fakeSession(async()=>{});
  assert.equal(await runToolFreeSession(classifier.session,complete=>complete('fixture'),controller.signal,budget,'classifier'),'fixture response');
  const executor=fakeSession(async()=>{});
  const report=await executeWithSession({session:executor.session,blockedCalls:()=>0},'fixture',controller.signal,budget);
  assert.equal(report.summary,'fixture response');
  const verifier=fakeSession(async()=>assert.fail('must not start'));
  await assert.rejects(runToolFreeSession(verifier.session,complete=>complete('fixture'),controller.signal,budget,'verifier'),error=>describeFailure(error,controller.signal).code==='attempt-budget-exceeded');
  assert.deepEqual(classifier.counts(),{prompts:1,disposals:1,aborts:0,unsubscribes:1});
  assert.deepEqual(executor.counts(),{prompts:1,disposals:1,aborts:0,unsubscribes:1});
  assert.deepEqual(verifier.counts(),{prompts:0,disposals:1,aborts:1,unsubscribes:1});
});

test('executor operation deadline signals SDK abort and disposes after settlement',async()=>{
  const controller=new AbortController(),budget=createOperationBudget(controller,{timeoutMs:5});
  const executor=fakeSession(()=>delay(10000,undefined,{signal:controller.signal}));
  await assert.rejects(executeWithSession({session:executor.session,blockedCalls:()=>0},'fixture',controller.signal,budget),error=>describeFailure(error,controller.signal).code==='deadline-exceeded');
  assert.deepEqual(executor.counts(),{prompts:1,disposals:1,aborts:1,unsubscribes:1});
});
