import type {ConnectorPhase} from '../connectors/lifecycle.ts';

export const gateKinds=['approval','review'] as const;
export const gateOutcomes=['affirmed','not-affirmed','alternate','cancelled','error'] as const;
export const toolKinds=['read','write','edit','bash','mcp','other'] as const;
export const toolOutcomes=['allowed','blocked','authorization-error','started','completed','error','unknown-result'] as const;
export const connectorKinds=['memory','mcp','sdd','rag'] as const;
export const connectorOperations=['probe','command','capture','recall','bootstrap','document-recall','workflow-open','checkpoint','workflow-close','recover','list-recoveries','inspect','direct-session'] as const;
export const connectorOutcomes=['returned','approved','stored','rejected','empty','disabled','not-configured','available','unavailable','denied','not-eligible','interactive-required','cancelled','error','degraded','reviewed'] as const;
export const connectorPhases=['starting','ready','failed','cancelled','closing','closed','close-failed','cleanup-uncertain'] as const satisfies readonly ConnectorPhase[];
export const testOutcomes=['exit-zero','failed','error','skipped','stale'] as const;
export const verificationOutcomes=['accepted','needs-review','cancelled','inconclusive'] as const;
type Member<T extends readonly string[]>=T[number];
export type ConnectorKind=Member<typeof connectorKinds>;
export type ConnectorOperation=Member<typeof connectorOperations>;
export type ConnectorOutcome=Member<typeof connectorOutcomes>;
export type ToolKind=Member<typeof toolKinds>;
export type WorkflowObservation=
  | {kind:'human-gate';gate:Member<typeof gateKinds>;outcome:Member<typeof gateOutcomes>;durationMs:number}
  | {kind:'tool-observation';tool:ToolKind;outcome:Member<typeof toolOutcomes>}
  | {kind:'connector-operation';connector:ConnectorKind;operation:ConnectorOperation;outcome:ConnectorOutcome;durationMs:number}
  | {kind:'connector-phase';connector:ConnectorKind;phase:ConnectorPhase}
  | {kind:'test-result';status:Member<typeof testOutcomes>}
  | {kind:'verification-result';status:Member<typeof verificationOutcomes>;supported:number;total:number};
export type WorkflowObserver=(event:WorkflowObservation)=>void;
const is=<T extends readonly string[]>(values:T,v:unknown):v is T[number]=>typeof v==='string'&&values.includes(v);
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const elapsed=(start:number)=>Math.max(0,Math.round(performance.now()-start));
export function projectWorkflowObservation(value:unknown):WorkflowObservation|undefined{
  if(!value||typeof value!=='object'||Array.isArray(value))return undefined;
  const v=value as Record<string,unknown>;
  switch(v.kind){
    case 'human-gate':if(is(gateKinds,v.gate)&&is(gateOutcomes,v.outcome)&&count(v.durationMs))return {kind:v.kind,gate:v.gate,outcome:v.outcome,durationMs:v.durationMs};break;
    case 'tool-observation':if(is(toolKinds,v.tool)&&is(toolOutcomes,v.outcome))return {kind:v.kind,tool:v.tool,outcome:v.outcome};break;
    case 'connector-operation':if(is(connectorKinds,v.connector)&&is(connectorOperations,v.operation)&&is(connectorOutcomes,v.outcome)&&count(v.durationMs))return {kind:v.kind,connector:v.connector,operation:v.operation,outcome:v.outcome,durationMs:v.durationMs};break;
    case 'connector-phase':if(is(connectorKinds,v.connector)&&is(connectorPhases,v.phase))return {kind:v.kind,connector:v.connector,phase:v.phase};break;
    case 'test-result':if(is(testOutcomes,v.status))return {kind:v.kind,status:v.status};break;
    case 'verification-result':if(is(verificationOutcomes,v.status)&&count(v.supported)&&count(v.total)&&v.supported<=v.total)return {kind:v.kind,status:v.status,supported:v.supported,total:v.total};break;
  }
}
export function observe(observer:WorkflowObserver|undefined,event:WorkflowObservation){
  try{observer?.(event);}catch{/* observational only */}
}
/** Only report the answer category, never the prompt, response text or inferred permission. */
export async function measureGate<T extends string|boolean>(gate:Member<typeof gateKinds>,action:()=>Promise<T>,signal:AbortSignal|undefined,observer?:WorkflowObserver):Promise<T>{
  if(!observer)return action();
  const start=performance.now();
  try{
    const result=await action();
    const answer=typeof result==='string'?result.trim().toLowerCase():result;
    const outcome=signal?.aborted?'cancelled':answer===true||answer==='s'?'affirmed':
      gate==='review'&&typeof answer==='string'&&['simple','task','sdd','clarify'].includes(answer)?'alternate':'not-affirmed';
    observe(observer,{kind:'human-gate',gate,outcome,durationMs:elapsed(start)});
    return result;
  }catch(error){observe(observer,{kind:'human-gate',gate,outcome:signal?.aborted?'cancelled':'error',durationMs:elapsed(start)});throw error;}
}
export function toolKind(name:string,allowedMcp:readonly string[]=[]):ToolKind{
  if(is(['read','write','edit','bash'] as const,name))return name;
  return allowedMcp.includes(name)&&name.startsWith('mcp__')?'mcp':'other';
}
export async function measureToolAuthorization<T extends {block:true}|undefined>(name:string,action:()=>Promise<T>,observer?:WorkflowObserver,allowedMcp:readonly string[]=[]):Promise<T>{
  if(!observer)return action();
  const tool=toolKind(name,allowedMcp);
  try{const result=await action();observe(observer,{kind:'tool-observation',tool,outcome:result?.block?'blocked':'allowed'});return result;}
  catch(error){observe(observer,{kind:'tool-observation',tool,outcome:'authorization-error'});throw error;}
}
export function observeToolExecution(event:{type:string;toolName?:string;isError?:boolean},observer?:WorkflowObserver,allowedMcp:readonly string[]=[]){
  if(!observer||typeof event.toolName!=='string')return;
  if(event.type==='tool_execution_start')observe(observer,{kind:'tool-observation',tool:toolKind(event.toolName,allowedMcp),outcome:'started'});
  if(event.type==='tool_execution_end')observe(observer,{kind:'tool-observation',tool:toolKind(event.toolName,allowedMcp),outcome:event.isError===true?'error':event.isError===false?'completed':'unknown-result'});
}
/** A high-level connector operation can include gates and cleanup. 'returned' is
 * not proof of success; only explicit adapter outcomes are classified. */
export async function measureConnector<T>(connector:ConnectorKind,operation:ConnectorOperation,action:()=>Promise<T>,
  signal:AbortSignal|undefined,observer?:WorkflowObserver,project?:(result:T)=>ConnectorOutcome):Promise<T>{
  if(!observer)return action();
  const start=performance.now();
  try{
    const result=await action();
    let outcome:ConnectorOutcome='returned';
    try{const candidate=project?.(result);if(is(connectorOutcomes,candidate))outcome=candidate;}catch{/* observer projection only */}
    observe(observer,{kind:'connector-operation',connector,operation,outcome:signal?.aborted?'cancelled':outcome,durationMs:elapsed(start)});
    return result;
  }catch(error){observe(observer,{kind:'connector-operation',connector,operation,outcome:signal?.aborted?'cancelled':'error',durationMs:elapsed(start)});throw error;}
}
