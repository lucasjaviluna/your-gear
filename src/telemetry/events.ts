import { randomUUID } from 'node:crypto';
import {projectWorkflowObservation,type WorkflowObservation} from './workflow-observation.ts';
import {parseSelectedModel,parseAttemptUsage,type SelectedModel,type AttemptUsage} from './model-identity.ts';
import type { RequestIdentity,RequestRoute,RequestStatus } from '../request.ts';
import type { RequestPhase } from '../request-lifecycle.ts';
import type { FailureCode } from '../reliability/failure.ts';
import type { ModelOperation,OperationObservation } from '../reliability/operation-budget.ts';

export const TELEMETRY_PREFIX='Your Gear telemetry: ';
export const TELEMETRY_SCHEMA=3;
export type InvocationKind='direct'|'auto'|'task'|'recovery'|'classification'|'route-review'|'planning'|'sdd'|'connector'|'memory'|'inspection'|'auth'|'models';
export const routes=['direct','task','sdd','auto'] as const;
export const phases=['preparing','classifying','route-review','context-review','planning','plan-review','execution-review','executing','verifying'] as const;
export const operations=['direct','classifier','planner','executor','verifier'] as const;
export const statuses=['completed','accepted','needs-review','inconclusive','cancelled','blocked','failed','needs-clarification'] as const;
export const failures=['invalid-configuration','authentication-required','model-unavailable','provider-error','transient-provider-error','generation-limit','deferred-response','empty-response','connector-unavailable','approval-denied','cancelled','deadline-exceeded','attempt-budget-exceeded','consumption-budget-exceeded','usage-unavailable','workspace-busy','workspace-lock-uncertain','unknown'] as const;
export const modes=['direct','auto','task','recovery','classification','route-review','planning','sdd','connector','memory','inspection','auth','models'] as const;
export const uuid=(id:unknown):id is string=>typeof id==='string'&&id.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
export const integer=(value:unknown):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0;
export const known=<T extends string>(values:readonly T[],value:unknown):value is T=>typeof value==='string'&&values.includes(value as T);
export function invocationKind(args:readonly string[]):InvocationKind{
  switch(args[0]){
    case '--auto':return 'auto';
    case '--run-task':return 'task';
    case '--recover':return 'recovery';
    case '--analyze-only':return 'classification';
    case '--review-route':return 'route-review';
    case '--plan':return 'planning';
    case 'openspec':return 'sdd';
    case 'connectors':return 'connector';
    case 'memory':return 'memory';
    case 'telemetry':case 'workspace':case 'workflow':case 'workflows':return 'inspection';
    case 'auth':return 'auth';
    case 'models':return 'models';
    default:return 'direct';
  }
}

type Payload=WorkflowObservation
  | {kind:'invocation-start';mode:InvocationKind}
  | {kind:'request-linked';route:RequestRoute}
  | {kind:'workflow-linked';parentWorkflowId?:string}
  | {kind:'phase-entered';phase:RequestPhase}
  | {kind:'model-attempt';operation:ModelOperation;attempt:number;status:'started'|'completed'|'failed'|'cancelled';durationMs?:number;failureCode?:FailureCode;model?:SelectedModel|null;usage?:AttemptUsage|null}
  | {kind:'retry-scheduled';operation:ModelOperation;retry:number;delayMs:number}
  | {kind:'model-budget-exhausted';operation:ModelOperation;attempts:number}
  | {kind:'invocation-end';exitCode:number;requestStatus?:RequestStatus;failureCode?:FailureCode;cleanupUncertain:boolean;cleanupFailed:boolean;abortedDuringWork:boolean};
export type TelemetryEvent=Readonly<Payload&{schema:1|2|3;runId:string;seq:number;at:string;elapsedMs:number;requestId?:string;workflowId?:string}>;
type End={exitCode:number;requestStatus?:RequestStatus;failureCode?:FailureCode;cleanupUncertain:boolean;cleanupFailed:boolean;abortedDuringWork:boolean};

/** Opt-in, one in-process stream per CLI invocation. No prompts, paths,
 * model output, arbitrary labels, digests of user text, or raw SDK events. */
export function createTelemetry(mode:InvocationKind,emit:(event:TelemetryEvent)=>void,clock={now:()=>new Date(),monotonic:()=>performance.now()}){
  const runId=randomUUID(),start=clock.monotonic();
  let seq=0,closed=false,requestId:string|undefined,workflowId:string|undefined;
  const report=(payload:Payload)=>{
    if(closed)return;
    try{
      const event=Object.freeze({schema:TELEMETRY_SCHEMA,runId,seq:++seq,at:clock.now().toISOString(),
        elapsedMs:Math.max(0,Math.round(clock.monotonic()-start)),
        ...(requestId?{requestId}:{}),...(workflowId?{workflowId}:{}),...payload}) as TelemetryEvent;
      emit(event);
    }catch{/* observer must never change authority, execution or outcome */}
  };
  report({kind:'invocation-start',mode:known(modes,mode)?mode:'direct'});
  return {
    linkRequest(request:RequestIdentity){
      if(closed||requestId||!uuid(request.id)||!known(routes,request.route))return;
      requestId=request.id;report({kind:'request-linked',route:request.route});
    },
    linkWorkflow(id:string,parentId?:string){
      if(closed||workflowId||!uuid(id)||id===requestId)return;
      workflowId=id;
      report({kind:'workflow-linked',...(uuid(parentId)&&parentId!==id?{parentWorkflowId:parentId}:{})});
    },
    phase(phase:RequestPhase){
      if(requestId&&known(phases,phase))report({kind:'phase-entered',phase});
    },
    operation(event:OperationObservation){
      if(!known(operations,event.operation))return;
      const operation=event.operation;
      if(event.status==='budget-exhausted'&&integer(event.attempts)){
        report({kind:'model-budget-exhausted',operation,attempts:event.attempts});return;
      }
      if(event.status==='retry-scheduled'&&integer(event.retry)&&integer(event.delayMs)){
        report({kind:'retry-scheduled',operation,retry:event.retry,delayMs:event.delayMs});return;
      }
      if(known(['started','completed','failed','cancelled'] as const,event.status)&&'attempt' in event&&integer(event.attempt)&&event.attempt>0){
        report({kind:'model-attempt',operation,attempt:event.attempt,status:event.status,
          ...('durationMs' in event&&integer(event.durationMs)?{durationMs:event.durationMs}:{}),
          ...('failureCode' in event&&known(failures,event.failureCode)?{failureCode:event.failureCode}:{}),
          ...(event.status==='started'?{model:parseSelectedModel('model' in event?event.model:undefined)??null}:{usage:parseAttemptUsage('usage' in event?event.usage:undefined)??null})});
      }
    },
    workflow(event:WorkflowObservation){
      const payload=projectWorkflowObservation(event);if(payload)report(payload);
    },
    finish(end:End){
      if(closed)return;
      report({kind:'invocation-end',exitCode:integer(end.exitCode)?end.exitCode:1,
        ...(known(statuses,end.requestStatus)?{requestStatus:end.requestStatus}:{}),
        ...(known(failures,end.failureCode)?{failureCode:end.failureCode}:{}),
        cleanupUncertain:end.cleanupUncertain===true,cleanupFailed:end.cleanupFailed===true,abortedDuringWork:end.abortedDuringWork===true});
      closed=true;
    },
  };
}
export type Telemetry=ReturnType<typeof createTelemetry>;
export function optInTelemetry(env:NodeJS.ProcessEnv,args:readonly string[],write:(text:string)=>void,persist?:(event:TelemetryEvent)=>void):Telemetry|undefined{
  if(env.YOUR_GEAR_TELEMETRY!=='1'||(args.length===1&&['--help','-h','--version'].includes(args[0])))return undefined;
  try{return createTelemetry(invocationKind(args),event=>{try{persist?.(event);}catch{/* observation only */}write(TELEMETRY_PREFIX+JSON.stringify(event)+'\n');});}
  catch{return undefined;}
}
