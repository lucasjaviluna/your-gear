import type {TelemetryEvent} from './events.ts';
import {gateKinds,gateOutcomes,toolKinds,toolOutcomes,connectorKinds,connectorOperations,connectorOutcomes,connectorPhases,testOutcomes,verificationOutcomes} from './workflow-observation.ts';

type Counts<K extends string>=Record<K,number>;
const counts=<K extends string>(keys:readonly K[])=>Object.fromEntries(keys.map(k=>[k,0])) as Counts<K>;
const duration=(total:number|null,value:number)=>total===null||!Number.isSafeInteger(total+value)?null:total+value;
const gateRow=()=>({count:0,durationMs:0 as number|null,outcomes:counts(gateOutcomes)});
const connectorRow=()=>({count:0,durationMs:0 as number|null,outcomes:counts(connectorOutcomes)});
const requestStatuses=['completed','accepted','needs-review','inconclusive','cancelled','blocked','failed','needs-clarification'] as const;
export function summarizeWorkflowMetrics(runs:readonly (readonly TelemetryEvent[])[]){
  const gates={approval:gateRow(),review:gateRow()};
  const tools=Object.fromEntries(toolKinds.map(tool=>[tool,counts(toolOutcomes)])) as Record<typeof toolKinds[number],Counts<typeof toolOutcomes[number]>>;
  const connectorGroups=new Map<string,ReturnType<typeof connectorRow>&{connector:typeof connectorKinds[number];operation:typeof connectorOperations[number]}>();
  const phases=Object.fromEntries(connectorKinds.map(k=>[k,counts(connectorPhases)])) as Record<typeof connectorKinds[number],Counts<typeof connectorPhases[number]>>;
  const tests=counts(testOutcomes),verification={outcomes:counts(verificationOutcomes),supported:0 as number|null,total:0 as number|null};
  const requests=counts(requestStatuses);
  let coveredRuns=0,legacyRuns=0,noRequestRuns=0,nonzeroExit=0,cleanupFailed=0,cleanupUncertain=0;
  for(const events of runs){
    if(events[0]?.schema!==3){legacyRuns++;continue;}
    coveredRuns++;
    for(const e of events){
      switch(e.kind){
        case 'human-gate':{
          const row=gates[e.gate];row.count++;row.durationMs=duration(row.durationMs,e.durationMs);row.outcomes[e.outcome]++;break;
        }
        case 'tool-observation':tools[e.tool][e.outcome]++;break;
        case 'connector-operation':{
          const key=JSON.stringify([e.connector,e.operation]);
          let row=connectorGroups.get(key);
          if(!row){row={connector:e.connector,operation:e.operation,...connectorRow()};connectorGroups.set(key,row);}
          row.count++;row.durationMs=duration(row.durationMs,e.durationMs);row.outcomes[e.outcome]++;break;
        }
        case 'connector-phase':phases[e.connector][e.phase]++;break;
        case 'test-result':tests[e.status]++;break;
        case 'verification-result':verification.outcomes[e.status]++;verification.supported=duration(verification.supported,e.supported);verification.total=duration(verification.total,e.total);break;
        case 'invocation-end':
          if(e.requestStatus)requests[e.requestStatus]++;else noRequestRuns++;
          if(e.exitCode!==0)nonzeroExit++;
          if(e.cleanupFailed)cleanupFailed++;
          if(e.cleanupUncertain)cleanupUncertain++;
          break;
      }
    }
  }
  return {coveredRuns,legacyRuns,gates,tools,connectors:{operations:[...connectorGroups.values()],phases},tests,verification,requests,noRequestRuns,nonzeroExit,cleanupFailed,cleanupUncertain};
}
export type WorkflowMetrics=ReturnType<typeof summarizeWorkflowMetrics>;
