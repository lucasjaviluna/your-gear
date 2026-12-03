import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { GearFailure, describeFailure, failureExitCode, formatFailure } from '../src/reliability/failure.ts';
import { readDeadlineMs, startDeadline } from '../src/reliability/deadline.ts';
import { createResponseOutput } from '../src/response-output.ts';
import { readConfiguration } from '../src/config.ts';
import { selectModel } from '../src/model-selection.ts';

test('only trusted typed codes are classified; arbitrary messages and code fields are unknown',()=>{
  assert.equal(describeFailure(new Error('HTTP 429 network timeout')).code,'unknown');
  assert.equal(describeFailure({code:'provider-error',message:'PRIVATE'}).code,'unknown');
  const failure=new GearFailure('provider-error','PRIVATE_TOKEN');
  assert.deepEqual(describeFailure(failure),{code:'provider-error',action:'inspect-provider',automaticRetry:false});
  assert.doesNotMatch(formatFailure(failure),/PRIVATE_TOKEN/);
});

test('model stop reasons classify without interpreting provider text',()=>{
  for(const [stopReason,code] of [['error','provider-error'],['length','generation-limit'],['deferred','deferred-response'],['aborted','cancelled'],['stop','empty-response']] as const){
    const output=createResponseOutput(()=>{});
    output.onEvent({type:'message_end',message:{role:'assistant',stopReason,errorMessage:'HTTP 401 PRIVATE',content:[]}});
    assert.throws(()=>output.finish(),error=>describeFailure(error).code===code);
  }
});

test('config and model authentication errors are actionable',async()=>{
  assert.throws(()=>readConfiguration(['hi'],{YOUR_GEAR_AUTH_MODE:'bad'}),error=>describeFailure(error).code==='invalid-configuration');
  assert.throws(()=>readConfiguration(['hi'],{YOUR_GEAR_AUTH_MODE:'api-key'}),error=>describeFailure(error).code==='authentication-required');
  const runtime={
    isUsingSubscription:()=>false,getAvailable:async()=>[],getModels:()=>[],getModel:()=>undefined,
    setRuntimeApiKey:async()=>{},
  };
  await assert.rejects(selectModel(readConfiguration(['hi'],{}),runtime),error=>describeFailure(error).code==='authentication-required');
  await assert.rejects(selectModel(readConfiguration(['hi'],{YOUR_GEAR_AUTH_MODE:'api-key',YOUR_GEAR_API_KEY:'fixture',YOUR_GEAR_MODEL:'missing'}),runtime),error=>describeFailure(error).code==='model-unavailable');
});

test('deadline configuration is opt-in and rejects malformed and excessive limits',()=>{
  assert.equal(readDeadlineMs(undefined),undefined);
  assert.equal(readDeadlineMs('1'),1);
  assert.equal(readDeadlineMs('86400000'),86400000);
  for(const value of ['','0','-1','1.5','1e3',' 10','01','86400001','999999999','PRIVATE']){
    assert.throws(()=>readDeadlineMs(value),error=>describeFailure(error).code==='invalid-configuration'&&!String(error).includes('PRIVATE'));
  }
});

test('deadline aborts the shared signal and maps to exit 124 without retry',async()=>{
  const controller=new AbortController();
  const stopped=startDeadline(controller,5);
  try{
    await assert.rejects(delay(10000,undefined,{signal:controller.signal}),{name:'AbortError'});
    assert.deepEqual(describeFailure(new Error('untyped wrapper'),controller.signal),{code:'deadline-exceeded',action:'review-before-resuming',automaticRetry:false});
    assert.equal(failureExitCode(controller.signal),124);
  }finally{stopped();}
});

test('user cancellation wins over deadline; stopping timer prevents late abort',async()=>{
  const controller=new AbortController();
  const stop=startDeadline(controller,5);
  controller.abort();
  await delay(15);
  stop();
  assert.equal(describeFailure(undefined,controller.signal).code,'cancelled');
  assert.equal(failureExitCode(controller.signal),130);
  const completed=new AbortController();
  const stopCompleted=startDeadline(completed,5);
  stopCompleted();
  await delay(15);
  assert.equal(completed.signal.aborted,false);
  assert.equal(failureExitCode(completed.signal),1);
});
