import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createOperationBudget} from '../src/reliability/operation-budget.ts';
import {GearFailure} from '../src/reliability/failure.ts';
import {createTelemetry,type TelemetryEvent} from '../src/telemetry/events.ts';
import {inspectTelemetry,parseTelemetryEvent} from '../src/telemetry/trace.ts';
import {parseSelectedModel,selectedModelIdentity,parseAttemptUsage} from '../src/telemetry/model-identity.ts';

const model=selectedModelIdentity({provider:'openai',id:'gpt-fixture'},'pi-subscription')!;
const other=selectedModelIdentity({provider:'anthropic',id:'claude-fixture'},'api-key')!;
const usage=(totalTokens:number,stopReason='stop')=>({type:'message_end',message:{role:'assistant',stopReason,usage:{totalTokens}}});
const done={exitCode:0,cleanupUncertain:false,cleanupFailed:false,abortedDuringWork:false};
const lines=(events:readonly unknown[])=>events.map(e=>JSON.stringify(e)).join('\n');
function fixture(){
  const events:TelemetryEvent[]=[];
  const t=createTelemetry('classification',e=>events.push(e));
  const root=new AbortController(),legacy:string[]=[];
  const budget=createOperationBudget(root,{maxRetries:1,retryBaseMs:1,retryCapMs:1},s=>legacy.push(s),e=>t.operation(e));
  return {events,t,root,budget,legacy};
}
test('attempt deltas exactly match existing budget across roles, messages and retry',async()=>{
  const f=fixture();let n=0;
  await f.budget.retry('classifier',()=>f.budget.run('classifier',async()=>{
    f.budget.observe(usage(10));f.budget.observe({type:'message_update',message:usage(900)});
    if(++n===1)throw new GearFailure('transient-provider-error','PRIVATE_ERROR');
    f.budget.observe(usage(20));
  },model));
  await f.budget.run('planner',async()=>{f.budget.observe(usage(30));},other);
  f.budget.observe(usage(999)); // outside owned prompt
  f.t.finish(done);
  const report=inspectTelemetry(lines(f.events)),m=report.modelMetrics;
  assert.equal(report.totals.complete,1);
  assert.equal(m.total.attempts,3);assert.equal(m.total.failed,1);assert.equal(m.total.completed,2);
  assert.equal(m.total.reportedTokens,70);assert.equal(m.total.totalTokens,70);
  assert.equal(m.total.reportedTokens,f.budget.summary().reportedTokens);
  assert.equal(m.total.messages,f.budget.summary().messages);
  assert.equal(m.byRoleAndModel.length,2);
  assert.equal(m.byRoleAndModel[0].model?.authMode,'pi-subscription');
  assert.equal(m.byRoleAndModel[0].reportedTokens,40);
  assert.equal(m.byRoleAndModel[1].reportedTokens,30);
  assert.deepEqual(report.traces[0].modelMetrics?.total,m.total);
  assert.doesNotMatch(f.legacy.join(''),/gpt-fixture|claude-fixture|"usage":/);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE_ERROR|cost|price/);
});
test('known subtotal remains visible but total is null when usage is unknown',async()=>{
  const f=fixture();
  await f.budget.run('direct',async()=>{f.budget.observe(usage(15));f.budget.observe(usage(0,'error'));},model);
  await f.budget.run('executor',async()=>{},other);
  await f.budget.run('verifier',async()=>{f.budget.observe(usage(0));},other);
  f.t.finish(done);
  const {total,byRoleAndModel}=inspectTelemetry(lines(f.events)).modelMetrics;
  assert.equal(total.reportedTokens,15);assert.equal(total.totalTokens,null);
  assert.equal(total.unknownUsage,2);assert.equal(total.messages,3);
  assert.equal(total.missingUsageAttempts,0);
  assert.equal(byRoleAndModel.find(g=>g.operation==='verifier')?.totalTokens,0);
  assert.equal(byRoleAndModel.find(g=>g.operation==='executor')?.totalTokens,null);
});
test('cancellation and budget thresholds still use same observed usage without double counting',async()=>{
  const events:TelemetryEvent[]=[];
  const t=createTelemetry('direct',e=>events.push(e)),root=new AbortController();
  const budget=createOperationBudget(root,{maxReportedTokens:5},()=>{},e=>t.operation(e));
  await assert.rejects(budget.run('direct',async()=>{budget.observe(usage(7));},model),/presupuesto/);
  t.finish({...done,exitCode:1,abortedDuringWork:true,failureCode:'consumption-budget-exceeded'});
  const result=inspectTelemetry(lines(events)).modelMetrics.total;
  assert.equal(result.cancelled,1);assert.equal(result.totalTokens,7);assert.equal(result.reportedTokens,budget.summary().reportedTokens);
});
test('schema 1 remains inspectable but cannot imply zero or known model; mixed schemas in one run invalid',async()=>{
  const f=fixture();await f.budget.run('classifier',async()=>{f.budget.observe(usage(5));},model);f.t.finish(done);
  const old=f.events.map(e=>{
    if(e.kind==='model-attempt'){const {model:_m,usage:_u,...rest}=e;return {...rest,schema:1};}
    return {...e,schema:1};
  });
  const legacy=inspectTelemetry(lines(old));
  assert.equal(legacy.totals.complete,1);assert.equal(legacy.modelMetrics.total.totalTokens,null);
  assert.equal(legacy.modelMetrics.total.missingUsageAttempts,1);assert.equal(legacy.modelMetrics.total.unknownModelAttempts,1);
  const mixed=inspectTelemetry(lines([...f.events.slice(0,-1),old.at(-1)]));
  assert.equal(mixed.totals.invalid,1);assert.ok(mixed.traces[0].issues.includes('schema-change'));
  assert.equal(mixed.modelMetrics.excludedRuns,1);
});
test('exclude incomplete/invalid runs and keep recovery attempts separate by run',async()=>{
  const a=fixture(),b=fixture(),c=fixture();
  for(const f of [a,b,c])await f.budget.run('classifier',async()=>{f.budget.observe(usage(10));},model);
  a.t.finish(done);c.t.finish(done);
  const report=inspectTelemetry(lines([...a.events,...b.events,...c.events,c.events.at(-1)]));
  assert.deepEqual(report.totals,{complete:1,incomplete:1,invalid:1});
  assert.equal(report.modelMetrics.includedRuns,1);assert.equal(report.modelMetrics.excludedRuns,2);
  assert.equal(report.modelMetrics.total.totalTokens,10);
  assert.equal(report.traces[1].modelMetrics,undefined);
});
test('bounded model labels and strict nested usage, unsafe aggregate arithmetic is unknown',()=>{
  for(const value of [{...model,apiKey:'PRIVATE'},{...model,modelId:'https://example.org'},{...model,modelId:'x'.repeat(129)},{...model,modelId:'x\n'},{...model,authMode:'unknown'}])assert.equal(parseSelectedModel(value),undefined);
  for(const value of [{reportedTokens:1,unknownUsage:1,messages:1},{reportedTokens:0,unknownUsage:0,messages:0},{reportedTokens:-1,unknownUsage:0,messages:1},{reportedTokens:0,unknownUsage:2,messages:1},{reportedTokens:1,unknownUsage:0,messages:1,content:'PRIVATE'}])assert.equal(parseAttemptUsage(value),undefined);
  const events:TelemetryEvent[]=[];
  for(let i=0;i<2;i++){
    const t=createTelemetry('classification',e=>events.push(e));
    t.operation({operation:'classifier',attempt:1,status:'started',model});
    t.operation({operation:'classifier',attempt:1,status:'completed',durationMs:1,usage:{reportedTokens:Number.MAX_SAFE_INTEGER,unknownUsage:0,messages:1}});
    t.finish(done);
  }
  const report=inspectTelemetry(lines(events));
  assert.equal(report.modelMetrics.total.reportedTokens,null);assert.equal(report.modelMetrics.total.totalTokens,null);
  const start=events.find(e=>e.kind==='model-attempt'&&e.status==='started')!;
  assert.throws(()=>parseTelemetryEvent({...start,model:{...model,apiKey:'PRIVATE'}}),/inválido/);
  const terminal=events.find(e=>e.kind==='model-attempt'&&e.status==='completed')!;
  assert.throws(()=>parseTelemetryEvent({...terminal,usage:{reportedTokens:3,unknownUsage:1,messages:1}}),/inválido/);
});
