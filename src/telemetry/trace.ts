import {projectWorkflowObservation} from './workflow-observation.ts';
import {summarizeWorkflowMetrics,type WorkflowMetrics} from './workflow-metrics.ts';
import {parseSelectedModel,parseAttemptUsage} from './model-identity.ts';
import {summarizeModelMetrics,type ModelMetrics} from './model-metrics.ts';
import {TELEMETRY_PREFIX,routes,phases,operations,statuses,failures,modes,uuid,integer,known,type TelemetryEvent} from './events.ts';

export const MAX_TRACE_BYTES=8*1024*1024;
export const MAX_EVENT_BYTES=4096;
export const MAX_EVENTS=20000;
export const MAX_RUNS=512;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const utc=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
const bool=(v:unknown)=>typeof v==='boolean';
const positive=(v:unknown)=>integer(v)&&v>0;

/** Schema validation only: unknown fields are rejected, not echoed or silently accepted. */
export function parseTelemetryEvent(value:unknown):TelemetryEvent{
  const invalid=()=>new Error('Evento de telemetría inválido.');
  if(!record(value))throw invalid();
  const v=value;
  if((v.schema!==1&&v.schema!==2&&v.schema!==3)||!uuid(v.runId)||!positive(v.seq)||!utc(v.at)||!integer(v.elapsedMs)||
    (Object.hasOwn(v,'requestId')&&!uuid(v.requestId))||(Object.hasOwn(v,'workflowId')&&!uuid(v.workflowId)))throw invalid();
  const base=['schema','runId','seq','at','elapsedMs','kind','requestId','workflowId'];
  const shape=(required:string[],optional:string[]=[])=>required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>base.includes(k)||required.includes(k)||optional.includes(k));
  let valid=false;
  switch(v.kind){
    case 'invocation-start':valid=shape(['mode'])&&known(modes,v.mode);break;
    case 'request-linked':valid=shape(['route'])&&known(routes,v.route)&&uuid(v.requestId);break;
    case 'workflow-linked':valid=shape([],['parentWorkflowId'])&&uuid(v.workflowId)&&(!Object.hasOwn(v,'parentWorkflowId')||uuid(v.parentWorkflowId));break;
    case 'phase-entered':valid=shape(['phase'])&&known(phases,v.phase)&&uuid(v.requestId);break;
    case 'model-attempt':{
      const startFields=v.schema!==1?['model']:[],endFields=v.schema!==1?['usage']:[];
      const modelValid=v.schema===1||v.model===null||!!parseSelectedModel(v.model);
      const usageValid=v.schema===1||v.usage===null||!!parseAttemptUsage(v.usage);
      valid=known(operations,v.operation)&&positive(v.attempt)&&(
        v.status==='started'?shape(['operation','attempt','status',...startFields])&&modelValid:
        v.status==='completed'?shape(['operation','attempt','status','durationMs',...endFields])&&integer(v.durationMs)&&usageValid:
        (v.status==='failed'||v.status==='cancelled')&&shape(['operation','attempt','status','durationMs','failureCode',...endFields])&&integer(v.durationMs)&&known(failures,v.failureCode)&&usageValid);
      break;
    }
    case 'retry-scheduled':valid=shape(['operation','retry','delayMs'])&&known(['classifier','planner','verifier'] as const,v.operation)&&positive(v.retry)&&integer(v.delayMs);break;
    case 'model-budget-exhausted':valid=shape(['operation','attempts'])&&known(operations,v.operation)&&integer(v.attempts);break;
    case 'human-gate':case 'tool-observation':case 'connector-operation':case 'connector-phase':case 'test-result':case 'verification-result':{
      const projected=projectWorkflowObservation(v);
      valid=v.schema===3&&!!projected&&shape(Object.keys(projected).filter(k=>k!=='kind'));
      break;
    }
    case 'invocation-end':
      valid=shape(['exitCode','cleanupUncertain','cleanupFailed','abortedDuringWork'],['requestStatus','failureCode'])&&integer(v.exitCode)&&
        bool(v.cleanupUncertain)&&bool(v.cleanupFailed)&&bool(v.abortedDuringWork)&&
        (!Object.hasOwn(v,'requestStatus')||known(statuses,v.requestStatus))&&(!Object.hasOwn(v,'failureCode')||known(failures,v.failureCode));
      break;
  }
  if(!valid)throw invalid();
  return Object.freeze({...v}) as TelemetryEvent;
}

export type TraceIssue='missing-start'|'missing-end'|'sequence-gap'|'sequence-order'|'duplicate-start'|'after-end'|
  'elapsed-regression'|'request-link'|'workflow-link'|'phase-order'|'attempt-order'|'attempt-missing-start'|'attempt-unclosed'|
  'attempt-operation'|'attempt-overlap'|'retry-order'|'retry-without-failure'|'budget-count'|'end-request-status'|
  'reused-workflow'|'reused-request'|'recovery-cycle'|'self-parent'|'schema-change';
type TraceReport={
  runId:string;integrity:'complete'|'incomplete'|'invalid';events:number;issues:TraceIssue[];
  mode?:Extract<TelemetryEvent,{kind:'invocation-start'}>['mode'];
  requestId?:string;workflowId?:string;parentWorkflowId?:string;
  route?:Extract<TelemetryEvent,{kind:'request-linked'}>['route'];
  lastPhase?:Extract<TelemetryEvent,{kind:'phase-entered'}>['phase'];
  elapsedMs?:number;exitCode?:number;requestStatus?:Extract<TelemetryEvent,{kind:'invocation-end'}>['requestStatus'];
  failureCode?:Extract<TelemetryEvent,{kind:'invocation-end'}>['failureCode'];
  cleanupFailed?:boolean;cleanupUncertain?:boolean;abortedDuringWork?:boolean;
  attempts:{started:number;completed:number;failed:number;cancelled:number;unclosed:number};retries:number;
  recoveryParent:'none'|'observed'|'not-in-input';
  modelMetrics?:ModelMetrics;
  workflowMetrics?:WorkflowMetrics;
};
const incompleteIssues=new Set<TraceIssue>(['missing-start','missing-end','sequence-gap','attempt-missing-start','attempt-unclosed']);
function inspectRun(events:readonly TelemetryEvent[]):TraceReport{
  const issues=new Set<TraceIssue>();
  const report:TraceReport={runId:events[0].runId,integrity:'complete',events:events.length,issues:[],attempts:{started:0,completed:0,failed:0,cancelled:0,unclosed:0},retries:0,recoveryParent:'none'};
  let previous=0,elapsed=0,started=false,ended=false,phase=-1,highestAttempt=0,retry=0,uncertain=false;
  let active:Extract<TelemetryEvent,{kind:'model-attempt'}>|undefined;
  let activeGap=false;
  let lastFailure:Extract<TelemetryEvent,{kind:'model-attempt'}>|undefined;
  for(const e of events){
    if(e.schema!==events[0].schema)issues.add('schema-change');
    if(e.seq<=previous)issues.add('sequence-order');
    else if(e.seq!==previous+1){issues.add('sequence-gap');uncertain=true;if(active)activeGap=true;}
    previous=Math.max(previous,e.seq);
    if(e.elapsedMs<elapsed)issues.add('elapsed-regression');
    elapsed=Math.max(elapsed,e.elapsedMs);
    if(ended)issues.add('after-end');
    if(e.kind==='invocation-start'){
      if(started||e.seq!==1)issues.add('duplicate-start');
      started=true;report.mode=e.mode;
      if(e.requestId||e.workflowId)issues.add('request-link');
    }
    if(e.kind==='request-linked'){
      if(report.requestId||e.workflowId)issues.add('request-link');
      report.requestId=e.requestId;report.route=e.route;
    }else if(e.requestId!==report.requestId){
      if(!uncertain||report.requestId!==undefined||!e.requestId)issues.add('request-link');
      else report.requestId=e.requestId;
    }
    if(e.kind==='workflow-linked'){
      if(report.workflowId||(!report.requestId&&!uncertain)||e.workflowId===e.requestId)issues.add('workflow-link');
      report.workflowId=e.workflowId;report.parentWorkflowId=e.parentWorkflowId;
      if(e.parentWorkflowId===e.workflowId||e.parentWorkflowId===e.requestId)issues.add('self-parent');
    }else if(e.workflowId!==report.workflowId){
      if(!uncertain||report.workflowId!==undefined||!e.workflowId)issues.add('workflow-link');
      else report.workflowId=e.workflowId;
    }
    if(e.kind==='phase-entered'){
      const next=phases.indexOf(e.phase);
      if(next<=phase||(!uncertain&&phase===-1&&next!==0))issues.add('phase-order');
      phase=next;report.lastPhase=e.phase;
    }
    if(e.kind==='model-attempt'){
      if(e.status==='started'){
        if(active){if(!activeGap)issues.add('attempt-overlap');report.attempts.unclosed++;}
        if(e.attempt<=highestAttempt||(!uncertain&&e.attempt!==highestAttempt+1))issues.add('attempt-order');
        highestAttempt=Math.max(highestAttempt,e.attempt);
        active=e;activeGap=false;report.attempts.started++;lastFailure=undefined;
      }else{
        report.attempts[e.status]++;
        if(!active){
          issues.add('attempt-missing-start');
          if(!uncertain)issues.add('attempt-order');
        }else if(active.attempt!==e.attempt||active.operation!==e.operation){
          if(!activeGap||active.attempt===e.attempt)issues.add('attempt-operation');else issues.add('attempt-missing-start');report.attempts.unclosed++;
        }
        highestAttempt=Math.max(highestAttempt,e.attempt);
        active=undefined;activeGap=false;lastFailure=e.status==='failed'?e:undefined;
      }
    }
    if(e.kind==='retry-scheduled'){
      if(e.retry<=retry||(!uncertain&&e.retry!==retry+1))issues.add('retry-order');
      if((active||!lastFailure||lastFailure.operation!==e.operation)&&!uncertain)issues.add('retry-without-failure');
      retry=Math.max(retry,e.retry);report.retries++;lastFailure=undefined;
    }
    if(e.kind==='model-budget-exhausted'&&((active&&!activeGap)||(!uncertain&&e.attempts!==highestAttempt)))issues.add('budget-count');
    if(e.kind==='invocation-end'){
      ended=true;report.elapsedMs=e.elapsedMs;report.exitCode=e.exitCode;report.requestStatus=e.requestStatus;report.failureCode=e.failureCode;
      report.cleanupFailed=e.cleanupFailed;report.cleanupUncertain=e.cleanupUncertain;report.abortedDuringWork=e.abortedDuringWork;
      if(Boolean(e.requestStatus)!==Boolean(e.requestId))issues.add('end-request-status');
    }
  }
  if(report.requestId&&phase===-1&&!uncertain&&ended)issues.add('phase-order');
  if(!started)issues.add('missing-start');
  if(!ended)issues.add('missing-end');
  if(active)report.attempts.unclosed++;
  if(report.attempts.unclosed)issues.add('attempt-unclosed');
  report.issues=[...issues];return classify(report);
}
function classify(report:TraceReport):TraceReport{
  report.integrity=report.issues.some(i=>!incompleteIssues.has(i))?'invalid':report.issues.length?'incomplete':'complete';
  return report;
}
function issue(report:TraceReport,code:TraceIssue){if(!report.issues.includes(code))report.issues.push(code);classify(report);}

/** Read mixed stderr or bare JSONL. Preserve per-run input order; never sort away corruption.
 * Ordinary stderr lines are ignored, never returned. Invalid event lines fail the entire input. */
export function inspectTelemetry(text:string,signal?:AbortSignal){
  if(Buffer.byteLength(text)>MAX_TRACE_BYTES)throw new Error('Entrada de telemetría demasiado grande.');
  const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/);
  const runs=new Map<string,TelemetryEvent[]>();
  let count=0;
  const prefixed=lines.some(line=>line.startsWith(TELEMETRY_PREFIX));
  for(let i=0;i<lines.length;i++){
    if(signal?.aborted)throw new Error('La lectura de telemetría fue cancelada.');
    const line=lines[i];
    if(!line.trim())continue;
    if(prefixed&&!line.startsWith(TELEMETRY_PREFIX))continue;
    const raw=prefixed?line.slice(TELEMETRY_PREFIX.length):line;
    let event:TelemetryEvent;
    try{
      if(Buffer.byteLength(raw)>MAX_EVENT_BYTES)throw new Error();
      event=parseTelemetryEvent(JSON.parse(raw));
    }catch{throw new Error('Evento de telemetría inválido en línea '+(i+1)+'.');}
    if(++count>MAX_EVENTS)throw new Error('Demasiados eventos de telemetría.');
    const group=runs.get(event.runId);
    if(group)group.push(event);
    else{
      if(runs.size>=MAX_RUNS)throw new Error('Demasiadas invocaciones de telemetría.');
      runs.set(event.runId,[event]);
    }
  }
  if(!count)throw new Error('No se encontraron eventos de telemetría.');
  const traces=[...runs.values()].map(inspectRun);
  const workflows=new Map<string,TraceReport>(),requests=new Map<string,TraceReport>();
  for(const trace of traces){
    for(const [id,map,code] of [[trace.workflowId,workflows,'reused-workflow'],[trace.requestId,requests,'reused-request']] as const){
      if(!id)continue;
      const existing=map.get(id);
      if(existing){issue(existing,code);issue(trace,code);}
      else map.set(id,trace);
    }
  }
  for(const trace of traces){
    if(!trace.parentWorkflowId)continue;
    trace.recoveryParent=workflows.has(trace.parentWorkflowId)?'observed':'not-in-input';
    const visited=new Set<TraceReport>();
    let cursor:TraceReport|undefined=trace;
    while(cursor){
      if(visited.has(cursor)){
        // Only the cycle members, not unrelated ancestors.
        let member=cursor;
        do{issue(member,'recovery-cycle');member=workflows.get(member.parentWorkflowId!)!;}while(member!==cursor);
        break;
      }
      visited.add(cursor);
      cursor=cursor.parentWorkflowId?workflows.get(cursor.parentWorkflowId):undefined;
    }
  }
  const totals={complete:0,incomplete:0,invalid:0};
  for(const trace of traces)totals[trace.integrity]++;
  const eligible:TelemetryEvent[][]=[];
  for(const trace of traces){
    if(trace.integrity!=='complete')continue;
    const events=runs.get(trace.runId)!;
    trace.modelMetrics=summarizeModelMetrics([events]);
    if(events[0].schema===3)trace.workflowMetrics=summarizeWorkflowMetrics([events]);
    eligible.push(events);
  }
  return {schema:3 as const,events:count,runs:traces.length,totals,traces,modelMetrics:{includedRuns:eligible.length,excludedRuns:traces.length-eligible.length,...summarizeModelMetrics(eligible)},workflowMetrics:{excludedRuns:traces.length-eligible.length,...summarizeWorkflowMetrics(eligible)}};
}
