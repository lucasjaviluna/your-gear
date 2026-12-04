import assert from 'node:assert/strict';
import { test } from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,writeFileSync,rmSync,truncateSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTelemetry,TELEMETRY_PREFIX,type TelemetryEvent} from '../src/telemetry/events.ts';
import {inspectTelemetry,parseTelemetryEvent,MAX_TRACE_BYTES} from '../src/telemetry/trace.ts';
import {inspectTraceFile} from '../src/telemetry/inspect-file.ts';

const end={exitCode:0,requestStatus:'accepted' as const,cleanupFailed:false,cleanupUncertain:false,abortedDuringWork:false};
const lines=(events:readonly unknown[])=>events.map(e=>JSON.stringify(e)).join('\n');
function fixture(parent?:string,workflowId=randomUUID()){
  const events:TelemetryEvent[]=[];
  const t=createTelemetry(parent?'recovery':'task',e=>events.push(e));
  const requestId=randomUUID();t.linkRequest({id:requestId,route:'task'});
  t.phase('preparing');t.linkWorkflow(workflowId,parent);t.phase('classifying');
  t.operation({operation:'classifier',attempt:1,status:'started'});
  t.operation({operation:'classifier',attempt:1,status:'failed',durationMs:10,failureCode:'transient-provider-error'});
  t.operation({operation:'classifier',status:'retry-scheduled',retry:1,delayMs:5});
  t.operation({operation:'classifier',attempt:2,status:'started'});
  t.operation({operation:'classifier',attempt:2,status:'completed',durationMs:20});
  t.phase('route-review');t.phase('planning');t.finish(end);
  return {events,workflowId,requestId};
}
test('complete trace retains failure/retry and acceptance separately; mixed stderr is never echoed',()=>{
  const {events,workflowId,requestId}=fixture();
  const report=inspectTelemetry('PRIVATE_PROMPT\n'+events.map(e=>TELEMETRY_PREFIX+JSON.stringify(e)).join('\r\n')+'\nPRIVATE_ERROR');
  assert.deepEqual(report.totals,{complete:1,incomplete:0,invalid:0});
  const trace=report.traces[0];
  assert.equal(trace.workflowId,workflowId);assert.equal(trace.requestId,requestId);
  assert.equal(trace.requestStatus,'accepted');assert.equal(trace.exitCode,0);
  assert.deepEqual(trace.attempts,{started:2,completed:1,failed:1,cancelled:0,unclosed:0});
  assert.equal(trace.retries,1);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE_/);
});
test('early failure and autonomous commands do not require a request or phase',()=>{
  const events:TelemetryEvent[]=[];
  const t=createTelemetry('classification',e=>events.push(e));
  t.operation({operation:'classifier',attempt:1,status:'started'});
  t.operation({operation:'classifier',attempt:1,status:'failed',durationMs:0,failureCode:'provider-error'});
  t.finish({...end,exitCode:1,requestStatus:undefined,failureCode:'provider-error'});
  const trace=inspectTelemetry(lines(events)).traces[0];
  assert.equal(trace.integrity,'complete');assert.equal(trace.failureCode,'provider-error');
  assert.equal(trace.requestId,undefined);
});
test('missing end, initial prefix and dropped attempt terminal are diagnosed without inventing outcome',()=>{
  const {events}=fixture();
  const started=events.findIndex(e=>e.kind==='model-attempt'&&e.status==='started');
  const partial=inspectTelemetry(lines(events.slice(0,started+1))).traces[0];
  assert.equal(partial.integrity,'incomplete');
  assert.ok(partial.issues.includes('missing-end'));assert.ok(partial.issues.includes('attempt-unclosed'));
  assert.equal(partial.exitCode,undefined);
  const tail=inspectTelemetry(lines(events.slice(3))).traces[0];
  assert.equal(tail.integrity,'incomplete');assert.ok(tail.issues.includes('missing-start'));
  const gap=inspectTelemetry(lines(events.filter((_,i)=>i!==started+1))).traces[0];
  assert.equal(gap.integrity,'incomplete');assert.ok(gap.issues.includes('sequence-gap'));
});
test('duplicate sequence, phase regression, mismatched operation, post-end event invalidate a trace',()=>{
  const {events}=fixture();
  const phaseIndex=events.findIndex(e=>e.kind==='phase-entered'&&e.phase==='classifying');
  const finishIndex=events.findIndex(e=>e.kind==='model-attempt'&&e.status==='failed');
  const mutate=(index:number,changes:object)=>events.map((e,i)=>i===index?{...e,...changes}:e);
  for(const [sample,expected] of [
    [[...events.slice(0,2),events[1],...events.slice(2)],'sequence-order'],
    [mutate(phaseIndex,{phase:'preparing'}),'phase-order'],
    [mutate(finishIndex,{operation:'planner'}),'attempt-operation'],
    [[...events,{...events[0],seq:events.length+1}],'after-end'],
    [mutate(3,{requestId:randomUUID()}),'request-link'],
  ] as const){
    const trace=inspectTelemetry(lines(sample)).traces[0];
    assert.equal(trace.integrity,'invalid');assert.ok(trace.issues.some(i=>i===expected),expected);
  }
});
test('interleaved runs preserve their own sequence and link recovery by workflow ID',()=>{
  const parent=fixture(),child=fixture(parent.workflowId);
  const interleaved=parent.events.flatMap((e,i)=>[e,child.events[i]]);
  const report=inspectTelemetry(lines(interleaved));
  assert.equal(report.runs,2);assert.equal(report.totals.complete,2);
  assert.equal(report.traces[1].recoveryParent,'observed');
  assert.equal(inspectTelemetry(lines(child.events)).traces[0].recoveryParent,'not-in-input');
  assert.equal(inspectTelemetry(lines(child.events)).traces[0].integrity,'complete');
});
test('duplicate workflow/request identity and recovery cycles are invalid',()=>{
  const a=randomUUID(),b=randomUUID();
  const cycle=inspectTelemetry(lines([...fixture(b,a).events,...fixture(a,b).events]));
  assert.equal(cycle.totals.invalid,2);assert.ok(cycle.traces.every(t=>t.issues.includes('recovery-cycle')));
  const first=fixture(),second=fixture(undefined,first.workflowId);
  const duplicated=inspectTelemetry(lines([...first.events,...second.events]));
  assert.equal(duplicated.totals.invalid,2);
  assert.ok(duplicated.traces.every(t=>t.issues.includes('reused-workflow')));
  const other=fixture();
  const sameRequest=other.events.map(e=>e.requestId?{...e,requestId:first.requestId}:e);
  assert.ok(inspectTelemetry(lines([...first.events,...sameRequest])).traces.every(t=>t.issues.includes('reused-request')));
});
test('schema rejects unknown versions, free text, invalid IDs, timestamps and malformed model boundaries',()=>{
  const {events}=fixture();
  const failure=events.find(e=>e.kind==='model-attempt'&&e.status==='failed')!;
  for(const value of [{...events[0],schema:99},{...events[0],prompt:'PRIVATE_SECRET'},
    {...events[0],runId:'PRIVATE_ID'},{...events[0],at:'2026-02-30T00:00:00.000Z'},
    {...events[0],elapsedMs:-1},{...failure,durationMs:undefined},{...failure,failureCode:'PRIVATE_ERROR'}]){
    assert.throws(()=>parseTelemetryEvent(value),/Evento de telemetría inválido/);
    assert.throws(()=>inspectTelemetry(lines([value])),/línea 1\./);
  }
  assert.throws(()=>inspectTelemetry(TELEMETRY_PREFIX+'{"PRIVATE_SECRET":'),error=>error instanceof Error&&error.message==='Evento de telemetría inválido en línea 1.');
  assert.throws(()=>inspectTelemetry(''),/No se encontraron/);
});
test('reader bounds and cancellation, regular UTF-8 file, safe diagnostics',t=>{
  const root=mkdtempSync(join(tmpdir(),'gear-telemetry-'));
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const file=join(root,'PRIVATE_FILE.jsonl'),events=fixture().events;
  writeFileSync(file,'\uFEFF'+lines(events));
  assert.equal(inspectTraceFile(file).totals.complete,1);
  const c=new AbortController();c.abort();
  assert.throws(()=>inspectTraceFile(file,c.signal),/cancelada/);
  writeFileSync(file,Buffer.from([0xff,0xfe,0xff]));
  assert.throws(()=>inspectTraceFile(file),error=>error instanceof Error&&!error.message.includes('PRIVATE_FILE'));
  truncateSync(file,MAX_TRACE_BYTES+1);
  assert.throws(()=>inspectTraceFile(file),/máximo 8 MiB/);
  assert.throws(()=>inspectTraceFile(root),/regular/);
  assert.throws(()=>inspectTelemetry(TELEMETRY_PREFIX+'x'.repeat(4097)),/línea 1/);
});
