import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SettingsManager } from '@earendil-works/pi-coding-agent';
import { GearFailure, describeFailure, failureExitCode } from '../src/reliability/failure.ts';
import { createOperationBudget, readOperationLimits } from '../src/reliability/operation-budget.ts';
import { controlledPiRetrySettings, isTransientAssistantFailure, retryDelay } from '../src/reliability/retry.ts';
import { reportedUsage } from '../src/reliability/usage.ts';
import { createResponseOutput } from '../src/response-output.ts';
import { runToolFreeSession } from '../src/tool-free-agent.ts';

const transient=()=>new GearFailure('transient-provider-error','PRIVATE_ERROR');
const usage=(tokens:number,stopReason='stop')=>({type:'message_end',message:{role:'assistant',stopReason,usage:{totalTokens:tokens}}});
const failed=(code:string,content:unknown[]=[])=>({role:'assistant',stopReason:'error',content,errorMessage:'PRIVATE_ERROR',diagnostics:[{error:{code}}]});
const fast={maxRetries:2,retryBaseMs:1,retryCapMs:1};

test('Pi pinned SDK honors explicit in-memory agent/provider retry settings',()=>{
  const settings=SettingsManager.inMemory({retry:controlledPiRetrySettings(),cacheWarming:'off'});
  assert.equal(settings.getRetryEnabled(),false);
  assert.equal(settings.getRetrySettings().maxRetries,0);
  assert.equal(settings.getProviderRetrySettings().maxRetries,0);
});

test('only structured transient transport failures without partial content qualify',()=>{
  assert.equal(isTransientAssistantFailure(failed('ECONNRESET')),true);
  for(const code of ['401','429','insufficient_quota','invalid_api_key','500','OTHER']){
    assert.equal(isTransientAssistantFailure(failed(code)),false);
  }
  assert.equal(isTransientAssistantFailure(failed('ECONNRESET',[{type:'text',text:'partial'}])),false);
  assert.equal(isTransientAssistantFailure({role:'assistant',stopReason:'error',content:[],errorMessage:'ECONNRESET HTTP 503'}),false);
  assert.equal(isTransientAssistantFailure({...failed('ECONNRESET'),diagnostics:[{error:{code:'ECONNRESET'}},{error:{code:'401'}}]}),false);
  const output=createResponseOutput(()=>{});
  output.onEvent({type:'message_end',message:failed('ECONNRESET')});
  assert.throws(()=>output.finish(),e=>describeFailure(e).code==='transient-provider-error');
  const partial=createResponseOutput(()=>{});
  partial.onEvent({type:'message_update',assistantMessageEvent:{type:'text_delta',delta:'partial'}});
  partial.onEvent({type:'message_end',message:failed('ECONNRESET')});
  assert.throws(()=>partial.finish(),e=>describeFailure(e).code==='provider-error');
});

test('retry configuration is opt-in, validated, and jitter bounded',()=>{
  assert.equal(readOperationLimits({}).maxRetries,undefined);
  assert.equal(readOperationLimits({YOUR_GEAR_MAX_RETRIES:'0'}).maxRetries,0);
  assert.throws(()=>readOperationLimits({YOUR_GEAR_MAX_RETRIES:'6'}),/YOUR_GEAR_MAX_RETRIES/);
  assert.throws(()=>readOperationLimits({YOUR_GEAR_MAX_REPORTED_TOKENS:'0'}),/YOUR_GEAR_MAX_REPORTED_TOKENS/);
  assert.throws(()=>readOperationLimits({YOUR_GEAR_RETRY_BASE_MS:'10',YOUR_GEAR_RETRY_CAP_MS:'9'}),/YOUR_GEAR_RETRY_BASE_MS/);
  assert.equal(retryDelay(1,100,250,()=>0),0);
  assert.equal(retryDelay(2,100,250,()=>0.9999),200);
  assert.equal(retryDelay(5,100,250,()=>0.9999),250);
});

test('retry succeeds using a fresh prompt and shares attempts and retries across roles',async()=>{
  const controller=new AbortController(),events:string[]=[];
  const budget=createOperationBudget(controller,{...fast,maxAttempts:4},e=>events.push(e));
  let calls=0;
  assert.equal(await budget.retry('classifier',()=>budget.run('classifier',async()=>{
    calls++;budget.observe(usage(3));
    if(calls===1)throw transient();
    return 'PRIVATE_RESULT';
  })),'PRIVATE_RESULT');
  await assert.rejects(budget.retry('planner',()=>budget.run('planner',async()=>{budget.observe(usage(2));throw transient();})),/PRIVATE_ERROR/);
  assert.equal(budget.summary().attempts,4);
  assert.equal(budget.summary().retries,2);
  assert.equal(budget.summary().reportedTokens,10);
  assert.doesNotMatch(events.join(''),/PRIVATE_/);
});

test('permanent, ambiguous, disabled, setup, and exhausted failures are not retried',async()=>{
  for(const error of [new Error('HTTP 503'),new GearFailure('authentication-required','auth'),new GearFailure('provider-error','quota'),new GearFailure('generation-limit','length')]){
    const budget=createOperationBudget(new AbortController(),fast);
    await assert.rejects(budget.retry('planner',()=>budget.run('planner',async()=>{throw error;})),e=>e===error);
    assert.equal(budget.summary().attempts,1);assert.equal(budget.summary().retries,0);
  }
  for(const limits of [{},{...fast,maxAttempts:1}]){
    const budget=createOperationBudget(new AbortController(),limits);
    await assert.rejects(budget.retry('classifier',()=>budget.run('classifier',async()=>{throw transient();})),/PRIVATE_ERROR/);
    assert.equal(budget.summary().attempts,1);assert.equal(budget.summary().retries,0);
  }
  const budget=createOperationBudget(new AbortController(),fast);
  await assert.rejects(budget.retry('planner',async()=>{throw transient();}),/PRIVATE_ERROR/);
  assert.equal(budget.summary().attempts,0);
  await assert.rejects(budget.retry('executor' as never,async()=>assert.fail('must not execute')),/sin herramientas/);
  await assert.rejects(budget.run('executor',async()=>{throw transient();}),/PRIVATE_ERROR/);
  assert.equal(budget.summary().retries,0);
});

test('cancellation during backoff does not start another prompt',async()=>{
  const controller=new AbortController();
  const budget=createOperationBudget(controller,{maxRetries:2},line=>{
    if(line.includes('retry-scheduled'))controller.abort(new GearFailure('cancelled','cancelled'));
  });
  await assert.rejects(budget.retry('classifier',()=>budget.run('classifier',async()=>{throw transient();})),/cancelled/);
  assert.equal(budget.summary().attempts,1);
  assert.equal(failureExitCode(controller.signal),130);
});

test('reported token budget counts assistant message_end only and cancels at threshold',async()=>{
  const controller=new AbortController(),budget=createOperationBudget(controller,{maxReportedTokens:10});
  budget.observe(usage(999)); // no active prompt
  await budget.run('classifier',async()=>{budget.observe(usage(4));budget.observe({type:'message_update',message:{usage:{totalTokens:999}}});});
  await assert.rejects(budget.run('executor',async()=>{budget.observe(usage(7));}),e=>describeFailure(e,controller.signal).code==='consumption-budget-exceeded');
  assert.equal(budget.summary().reportedTokens,11);
  assert.equal(budget.summary().messages,2);
  assert.equal(failureExitCode(controller.signal),1);
  await assert.rejects(budget.run('verifier',async()=>assert.fail('must not run')));
});

test('unknown usage is reported and configured consumption limit fails closed',async()=>{
  assert.equal(reportedUsage(usage(0,'error')),'unknown');
  assert.equal(reportedUsage(usage(-1)),'unknown');
  assert.equal(reportedUsage(usage(0)),0);
  const budget=createOperationBudget(new AbortController(),{});
  await budget.run('direct',async()=>{});
  assert.equal(budget.summary().unknownUsage,1);
  for(const emitUsage of [false,true]){
    const controller=new AbortController(),b=createOperationBudget(controller,{maxReportedTokens:10,...fast});
    await assert.rejects(b.retry('classifier',()=>b.run('classifier',async()=>{
      if(emitUsage)b.observe(usage(0,'error'));
      throw transient();
    })),e=>describeFailure(e,controller.signal).code==='usage-unavailable');
    assert.equal(b.summary().retries,0);assert.equal(b.summary().unknownUsage,1);
  }
});

test('tool-free retry reconstructs session and disposes previous one before next prompt',async()=>{
  const controller=new AbortController(),budget=createOperationBudget(controller,fast);
  let created=0,disposed=0;
  const result=await budget.retry('planner',async()=>{
    assert.equal(created,disposed);
    const number=++created;
    let listener:(event:unknown)=>void=()=>{};
    const session={
      agent:{state:{tools:[]}},
      subscribe:(fn:(event:unknown)=>void)=>{listener=fn;return ()=>{};},
      prompt:async()=>{listener({type:'message_end',message:number===1?{...failed('ECONNRESET'),usage:{totalTokens:2}}:{role:'assistant',stopReason:'stop',content:[{type:'text',text:'ok'}],usage:{totalTokens:3}}});},
      getLastAssistantText:()=>number===1?'':'ok',
      abort:async()=>{},
      dispose:()=>{disposed++;},
    } as unknown as Parameters<typeof runToolFreeSession>[0];
    return runToolFreeSession(session,complete=>complete('fixture'),controller.signal,budget,'planner');
  });
  assert.equal(result,'ok');assert.equal(created,2);assert.equal(disposed,2);
  assert.equal(budget.summary().reportedTokens,5);
});
