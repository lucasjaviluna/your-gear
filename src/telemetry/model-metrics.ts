import type {TelemetryEvent} from './events.ts';
import type {ModelOperation} from '../reliability/operation-budget.ts';
import type {SelectedModel,AttemptUsage} from './model-identity.ts';

type Attempt=Extract<TelemetryEvent,{kind:'model-attempt'}>;
type Metrics={
  attempts:number;completed:number;failed:number;cancelled:number;durationMs:number|null;
  reportedTokens:number|null;totalTokens:number|null;unknownUsage:number|null;messages:number|null;
  missingUsageAttempts:number;unknownModelAttempts:number;
};
type Group=Metrics&{operation:ModelOperation;model:SelectedModel|null};
export type ModelMetrics={total:Metrics;byRoleAndModel:Group[]};
function empty():Metrics{
  return {attempts:0,completed:0,failed:0,cancelled:0,durationMs:0,reportedTokens:0,totalTokens:0,
    unknownUsage:0,messages:0,missingUsageAttempts:0,unknownModelAttempts:0};
}
function add(a:number|null,b:number):number|null{
  if(a===null||!Number.isSafeInteger(a+b))return null;
  return a+b;
}
function accumulate(m:Metrics,model:SelectedModel|null,terminal:Attempt){
  m.attempts++;
  if(terminal.status==='started')return; // never called on start
  m[terminal.status]++;
  m.durationMs=add(m.durationMs,terminal.durationMs??0);
  if(!model)m.unknownModelAttempts++;
  const usage:AttemptUsage|null=terminal.usage??null;
  if(!usage)m.missingUsageAttempts++;
  else{
    m.reportedTokens=add(m.reportedTokens,usage.reportedTokens);
    m.unknownUsage=add(m.unknownUsage,usage.unknownUsage);
    m.messages=add(m.messages,usage.messages);
  }
  m.totalTokens=m.missingUsageAttempts||m.unknownUsage!==0?null:m.reportedTokens;
}
/** Only call with structurally complete runs. One terminal per paired SDK
 * attempt; no addition of aggregate budget logs or streaming deltas.
 * The selected model is not an attestation of the provider's actual routing. */
export function summarizeModelMetrics(runs:readonly (readonly TelemetryEvent[])[]):ModelMetrics{
  const total=empty(),groups=new Map<string,Group>();
  for(const events of runs){
    const starts=new Map<number,Attempt>();
    for(const e of events){
      if(e.kind!=='model-attempt')continue;
      if(e.status==='started'){starts.set(e.attempt,e);continue;}
      const start=starts.get(e.attempt);
      if(!start||start.operation!==e.operation)continue;
      starts.delete(e.attempt);
      const model=start.model??null;
      const key=JSON.stringify([e.operation,model?.provider??null,model?.modelId??null,model?.authMode??null]);
      let group=groups.get(key);
      if(!group){group={...empty(),operation:e.operation,model};groups.set(key,group);}
      accumulate(group,model,e);accumulate(total,model,e);
    }
  }
  if(!runs.length)total.totalTokens=null;
  return {total,byRoleAndModel:[...groups.values()]};
}
