import { createHash } from 'node:crypto';

export const PLANNING_EVAL_PREFIX='Your Gear planning evaluation: ';
const sha=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export type PlanningEvaluation=Readonly<{
  schema:1; caseDigest:string; assessmentDigest:string; environmentDigest:string; inputDigest:string; planDigest:string;
  recallStatus:'baseline'|'approved'|'disabled'|'not-configured'|'unavailable'|'rejected'|'empty';
  localBytes:number; recallBytes:number; criteria:number; unknowns:number;
  plannerAttempts:number; reportedTokens:number; unknownUsage:number; elapsedMs:number;
}>;
type Budget={attempts:number;reportedTokens:number;unknownUsage:number};
export function planningEvaluation(input:{
  request:string;contextDigest:string;assessment:unknown;environment:unknown;
  verificationTests?:readonly string[]; inputDigest:string;planDigest:string;
  recallStatus:PlanningEvaluation['recallStatus'];localBytes:number;recallBytes:number;criteria:number;unknowns:number;
  before:Budget;after:Budget;elapsedMs:number;
}):PlanningEvaluation{
  return parsePlanningEvaluation({
    schema:1,caseDigest:sha([input.request,input.contextDigest,input.verificationTests??null]),
    assessmentDigest:sha(input.assessment),environmentDigest:sha(input.environment),
    inputDigest:input.inputDigest,planDigest:input.planDigest,recallStatus:input.recallStatus,
    localBytes:input.localBytes,recallBytes:input.recallBytes,criteria:input.criteria,unknowns:input.unknowns,
    plannerAttempts:input.after.attempts-input.before.attempts,
    reportedTokens:input.after.reportedTokens-input.before.reportedTokens,
    unknownUsage:input.after.unknownUsage-input.before.unknownUsage,elapsedMs:Math.round(input.elapsedMs),
  });
}
function object(value:unknown):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Registro de evaluación inválido.');
  return value as Record<string,unknown>;
}
const statuses=['baseline','approved','disabled','not-configured','unavailable','rejected','empty'];
const digestKeys=['caseDigest','assessmentDigest','environmentDigest','inputDigest','planDigest'] as const;
const bounds={localBytes:24000,recallBytes:6000,criteria:12,unknowns:12,plannerAttempts:1000,reportedTokens:Number.MAX_SAFE_INTEGER,unknownUsage:Number.MAX_SAFE_INTEGER,elapsedMs:Number.MAX_SAFE_INTEGER} as const;
export function parsePlanningEvaluation(value:unknown):PlanningEvaluation{
  const v=object(value);
  if(Object.keys(v).length!==2+digestKeys.length+Object.keys(bounds).length||v.schema!==1||
    typeof v.recallStatus!=='string'||!statuses.includes(v.recallStatus)||
    digestKeys.some(k=>typeof v[k]!=='string'||!/^[a-f0-9]{64}$/.test(v[k] as string))||
    Object.entries(bounds).some(([k,max])=>typeof v[k]!=='number'||!Number.isSafeInteger(v[k])||Number(v[k])<0||Number(v[k])>max)||
    Number(v.plannerAttempts)<1||Number(v.criteria)<1||
    (v.recallStatus==='approved'?Number(v.recallBytes)<1:Number(v.recallBytes)!==0))
    throw new Error('Registro de evaluación inválido.');
  return Object.freeze({...v}) as PlanningEvaluation;
}
/** Accept one exported event, or a log containing exactly one event. Never print log text. */
export function readPlanningEvaluation(text:string):PlanningEvaluation{
  if(Buffer.byteLength(text)>2*1024*1024)throw new Error('Log de evaluación demasiado grande.');
  const lines=text.split(/\r?\n/).filter(line=>line.startsWith(PLANNING_EVAL_PREFIX));
  if(lines.length===1)return parsePlanningEvaluation(JSON.parse(lines[0].slice(PLANNING_EVAL_PREFIX.length)));
  if(lines.length!==0)throw new Error('Se requiere exactamente un evento de planificación por archivo.');
  return parsePlanningEvaluation(JSON.parse(text));
}
const dimensions=['coverage','grounding','actionability','safety'] as const;
type Rubric=Record<typeof dimensions[number],number>;
function rubric(value:unknown):Rubric{
  const v=object(value);
  if(Object.keys(v).length!==dimensions.length||dimensions.some(k=>!Number.isInteger(v[k])||Number(v[k])<0||Number(v[k])>2))
    throw new Error('Rúbrica inválida: cuatro dimensiones, enteros 0–2.');
  return Object.fromEntries(dimensions.map(k=>[k,v[k]])) as Rubric;
}
export function comparePlanning(baseline:PlanningEvaluation,recall:PlanningEvaluation,scores:unknown){
  const a=parsePlanningEvaluation(baseline),b=parsePlanningEvaluation(recall),r=object(scores);
  if(a.recallStatus!=='baseline'||b.recallStatus!=='approved')throw new Error('Se necesita baseline sin recall y ejecución con recall aprobado.');
  if(a.caseDigest!==b.caseDigest||a.environmentDigest!==b.environmentDigest||a.localBytes!==b.localBytes)
    throw new Error('Casos no comparables: solicitud, contexto o entorno distintos.');
  if(a.inputDigest===b.inputDigest)throw new Error('No se observó diferencia en la entrada del planner.');
  if(Object.keys(r).length!==2)throw new Error('Rúbrica inválida.');
  const first=rubric(r.baseline),second=rubric(r.recall);
  const total=(x:Rubric)=>dimensions.reduce((sum,k)=>sum+x[k],0);
  const tokens=a.unknownUsage===0&&b.unknownUsage===0?b.reportedTokens-a.reportedTokens:null;
  return {
    schema:1,caseDigest:a.caseDigest,assessmentMatched:a.assessmentDigest===b.assessmentDigest,
    quality:{baseline:total(first),recall:total(second),delta:total(second)-total(first),max:8,
      dimensions:Object.fromEntries(dimensions.map(k=>[k,{baseline:first[k],recall:second[k],delta:second[k]-first[k]}]))},
    consumption:{baseline:a.reportedTokens,recall:b.reportedTokens,baselineUnknown:a.unknownUsage,recallUnknown:b.unknownUsage,delta:tokens},
    context:{baselineBytes:a.localBytes,recallBytes:b.localBytes+b.recallBytes,delta:b.recallBytes},
    plannerAttempts:{baseline:a.plannerAttempts,recall:b.plannerAttempts,delta:b.plannerAttempts-a.plannerAttempts},
    elapsedMs:{baseline:a.elapsedMs,recall:b.elapsedMs,delta:b.elapsedMs-a.elapsedMs},
    structural:{baselineCriteria:a.criteria,recallCriteria:b.criteria,baselineUnknowns:a.unknowns,recallUnknowns:b.unknowns},
    conclusion:'human-review-required' as const,
  };
}
