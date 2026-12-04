import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createTelemetry,type TelemetryEvent} from '../src/telemetry/events.ts';
import {inspectTelemetry,parseTelemetryEvent} from '../src/telemetry/trace.ts';
import {measureGate,measureToolAuthorization,observeToolExecution,measureConnector,observe,toolKind,type WorkflowObservation} from '../src/telemetry/workflow-observation.ts';
import {withConnectorLifecycle} from '../src/connectors/lifecycle.ts';
import {createToolCallHandler} from '../src/gate.ts';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const done={exitCode:0,cleanupUncertain:false,cleanupFailed:false,abortedDuringWork:false};
const lines=(events:readonly unknown[])=>events.map(e=>JSON.stringify(e)).join('\n');
function fixture(){
  const events:TelemetryEvent[]=[];
  const t=createTelemetry('task',e=>events.push(e));
  const observer=(event:WorkflowObservation)=>t.workflow(event);
  const signal=new AbortController().signal;
  return {events,t,observer,signal};
}
test('gate categories and timing preserve exact return value without prompt or answer text',async()=>{
  const f=fixture(),root=new AbortController();
  assert.equal(await measureGate('approval',async()=>true,f.signal,f.observer),true);
  assert.equal(await measureGate('approval',async()=>false,f.signal,f.observer),false);
  assert.equal(await measureGate('review',async()=> ' task ',f.signal,f.observer),' task ');
  assert.equal(await measureGate('review',async()=> 'PRIVATE_ANSWER',f.signal,f.observer),'PRIVATE_ANSWER');
  assert.equal(await measureGate('review',async()=>{root.abort();return 's';},root.signal,f.observer),'s');
  await assert.rejects(measureGate('approval',async()=>{throw Error('PRIVATE_ERROR');},f.signal,f.observer),/PRIVATE_ERROR/);
  f.t.finish(done);
  const report=inspectTelemetry(lines(f.events)).workflowMetrics;
  assert.equal(report.gates.approval.count,3);
  assert.equal(report.gates.approval.outcomes.affirmed,1);
  assert.equal(report.gates.approval.outcomes['not-affirmed'],1);
  assert.equal(report.gates.approval.outcomes.error,1);
  assert.equal(report.gates.review.outcomes.alternate,1);
  assert.equal(report.gates.review.outcomes['not-affirmed'],1);
  assert.equal(report.gates.review.outcomes.cancelled,1);
  assert.ok(report.gates.review.durationMs!>=0);
  assert.doesNotMatch(JSON.stringify(f.events),/PRIVATE_/);
});
test('actual policy decisions and SDK tool observations are independent counts',async t=>{
  const f=fixture(),cwd=mkdtempSync(join(tmpdir(),'gear-workflow-metrics-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const gate=createToolCallHandler(cwd,async()=>false,[],f.signal);
  assert.equal(await measureToolAuthorization('read',()=>gate({toolName:'read',input:{path:'PRIVATE_PATH.ts'}}),f.observer),undefined);
  const denied=await measureToolAuthorization('write',()=>gate({toolName:'write',input:{path:'PRIVATE_PATH.ts',content:'PRIVATE_CONTENT'}}),f.observer);
  assert.equal(denied?.block,true);
  observeToolExecution({type:'tool_execution_start',toolName:'read'},f.observer);
  observeToolExecution({type:'tool_execution_end',toolName:'read',isError:true},f.observer);
  observeToolExecution({type:'tool_execution_end',toolName:'mcp__PRIVATE_NAME'},f.observer,['mcp__PRIVATE_NAME']);
  assert.equal(toolKind('mcp__PRIVATE_NAME',[]),'other');
  f.t.finish(done);
  const {tools}=inspectTelemetry(lines(f.events)).workflowMetrics;
  assert.equal(tools.read.allowed,1);assert.equal(tools.read.started,1);assert.equal(tools.read.error,1);
  assert.equal(tools.write.blocked,1);assert.equal(tools.write.started,0);
  assert.equal(tools.mcp['unknown-result'],1);
  assert.doesNotMatch(lines(f.events),/PRIVATE_/);
});
test('connector operations and lifecycle phases remain separate, failures never become successful outcomes',async()=>{
  const f=fixture();
  const result=await measureConnector('memory','recall',async()=>({status:'empty' as const,content:'PRIVATE_CONTENT'}),f.signal,f.observer,r=>r.status);
  assert.equal(result.content,'PRIVATE_CONTENT');
  await assert.rejects(measureConnector('mcp','direct-session',()=>withConnectorLifecycle({
    start:async()=>{},run:async()=>{throw Error('PRIVATE_FAILURE');},close:async()=>{throw Error('PRIVATE_CLOSE');},
    observe:phase=>observe(f.observer,{kind:'connector-phase',connector:'mcp',phase}),
  }),f.signal,f.observer),/PRIVATE_FAILURE/);
  await measureConnector('rag','document-recall',async()=>({status:'unavailable' as const}),f.signal,f.observer,r=>r.status);
  f.t.finish(done);
  const c=inspectTelemetry(lines(f.events)).workflowMetrics.connectors;
  assert.equal(c.operations.find(x=>x.connector==='memory')?.outcomes.empty,1);
  assert.equal(c.operations.find(x=>x.connector==='mcp')?.outcomes.error,1);
  assert.equal(c.operations.find(x=>x.connector==='rag')?.outcomes.unavailable,1);
  assert.equal(c.phases.mcp.starting,1);assert.equal(c.phases.mcp.ready,1);
  assert.equal(c.phases.mcp.failed,1);assert.equal(c.phases.mcp['close-failed'],1);
  assert.doesNotMatch(lines(f.events),/PRIVATE_/);
});
test('verification and final request outcome remain distinct; cleanup and nonzero exit are retained',()=>{
  const f=fixture();
  f.t.linkRequest({id:randomUUID(),route:'task'});f.t.phase('preparing');
  f.t.workflow({kind:'test-result',status:'exit-zero'});
  f.t.workflow({kind:'test-result',status:'skipped'});
  f.t.workflow({kind:'verification-result',status:'inconclusive',supported:1,total:2});
  f.t.finish({...done,exitCode:1,requestStatus:'inconclusive',cleanupFailed:true});
  const m=inspectTelemetry(lines(f.events)).workflowMetrics;
  assert.equal(m.tests['exit-zero'],1);assert.equal(m.tests.skipped,1);
  assert.equal(m.verification.outcomes.inconclusive,1);assert.equal(m.verification.supported,1);
  assert.equal(m.verification.total,2);assert.equal(m.requests.inconclusive,1);
  assert.equal(m.nonzeroExit,1);assert.equal(m.cleanupFailed,1);
});
test('legacy runs, incomplete runs and duplicate events never fabricate workflow metric coverage',()=>{
  const a=fixture(),b=fixture(),c=fixture();
  a.t.workflow({kind:'human-gate',gate:'approval',outcome:'affirmed',durationMs:1});a.t.finish(done);
  b.t.finish(done);
  c.t.workflow({kind:'human-gate',gate:'approval',outcome:'affirmed',durationMs:2});
  const legacy=b.events.map(e=>({...e,schema:2}));
  const report=inspectTelemetry(lines([...a.events,...legacy,...c.events]));
  assert.equal(report.workflowMetrics.coveredRuns,1);assert.equal(report.workflowMetrics.legacyRuns,1);
  assert.equal(report.workflowMetrics.excludedRuns,1);assert.equal(report.workflowMetrics.gates.approval.count,1);
  assert.equal(report.traces[1].workflowMetrics,undefined);assert.equal(report.traces[2].workflowMetrics,undefined);
  assert.equal(inspectTelemetry(lines([...a.events,a.events.at(-1)])).workflowMetrics.coveredRuns,0);
});
test('strict reader rejects extra fields, invalid counts and observations in old schema; emitter strips arbitrary properties',()=>{
  const f=fixture();
  f.t.workflow({...{kind:'tool-observation' as const,tool:'mcp' as const,outcome:'blocked' as const},...{name:'PRIVATE_NAME'}});
  const e=f.events[1];
  assert.doesNotMatch(JSON.stringify(e),/PRIVATE_NAME/);
  assert.throws(()=>parseTelemetryEvent({...e,name:'PRIVATE_NAME'}),/inválido/);
  assert.throws(()=>parseTelemetryEvent({...e,schema:2}),/inválido/);
  assert.throws(()=>parseTelemetryEvent({...e,tool:'PRIVATE_TOOL'}),/inválido/);
  assert.throws(()=>parseTelemetryEvent({...e,kind:'verification-result',tool:undefined,outcome:undefined,status:'accepted',supported:3,total:2}),/inválido/);
});
test('observer and outcome projection failure cannot alter existing behavior',async()=>{
  const broken=()=>{throw Error('observer');};
  assert.equal(await measureGate('approval',async()=>true,undefined,broken),true);
  assert.deepEqual(await measureToolAuthorization('write',async()=>({block:true as const,reason:'denied'}),broken),{block:true,reason:'denied'});
  assert.equal(await measureConnector('memory','command',async()=>42,undefined,broken,()=>{throw Error('projection');}),42);
  observeToolExecution({type:'tool_execution_start',toolName:'read'},broken);
  await assert.rejects(measureConnector('memory','command',async()=>{throw Error('original');},undefined,broken),/original/);
});
