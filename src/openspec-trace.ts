import {createHash} from 'node:crypto';
import type {ContextSnapshot} from './context-engine.ts';
import type {Plan} from './plan.ts';
import type {OpenSpecPlanSource} from './openspec-plan.ts';
import {parseOpenSpecRequirements,assessRequirementEvidence,requirementTraceItems,type ScenarioEvidenceBinding,type TestResultRef} from './openspec-requirement-verifier.ts';

export type SddTrace={schema:1;planDigest:string;treeDigest:string;bindings:ScenarioEvidenceBinding[];digest:string};
export type SddTraceDecision={status:'approved';digest:string};
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function sddRequirements(source:OpenSpecPlanSource,context:ContextSnapshot){
  const prefix='openspec/changes/'+source.change+'/specs/';
  return parseOpenSpecRequirements(source.change,context.entries.filter(e=>e.path.startsWith(prefix)));
}
export function scenarioCatalog(source:OpenSpecPlanSource,context:ContextSnapshot){
  return sddRequirements(source,context).flatMap(r=>requirementTraceItems(r).map(s=>({scenarioId:s.id,requirementId:r.id,path:r.path,requirement:r.name,scenario:s.name,kind:s.kind,delta:r.delta,...(r.renamedTo?{renamedTo:r.renamedTo}:{})})));
}
export function createSddTrace(raw:unknown,source:OpenSpecPlanSource,context:ContextSnapshot,plan:Plan,tests:readonly string[]):SddTrace{
  const requirements=sddRequirements(source,context);
  const scenarios=scenarioCatalog(source,context);
  if(!Array.isArray(raw)||raw.length!==scenarios.length||raw.length>128)throw new Error('El mapeo SDD debe cubrir todos los escenarios (máximo 128).');
  // Only actual code context, not spec text, may serve as implementation evidence.
  const eligibleFiles=context.entries.map(e=>e.path).filter(p=>!p.startsWith('openspec/')&&!tests.includes(p));
  const paths=(v:unknown,max:number):string[]=>{
    if(!Array.isArray(v)||!v.length||v.length>max||!v.every(p=>typeof p==='string'&&p.length<=512)||new Set(v).size!==v.length)throw new Error('Rutas de evidencia SDD inválidas.');
    return [...v];
  };
  const bindings:ScenarioEvidenceBinding[]=raw.map(row=>{
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).length!==3||
      !['scenarioId','files','tests'].every(k=>Object.hasOwn(row,k))||typeof row.scenarioId!=='string')throw new Error('Asociación SDD inválida.');
    return {scenarioId:row.scenarioId,files:paths(row.files,8),tests:paths(row.tests,3)};
  });
  const readiness=assessRequirementEvidence({requirements,bindings,contextPaths:eligibleFiles,selectedTests:tests,testResults:[]});
  if(readiness.some(r=>r.status!=='test-not-run'))throw new Error('Faltan asociaciones SDD explícitas o fuentes seleccionadas.');
  // A mapping is a candidate; human approval is separate. Canonical scenario order.
  const canonical=scenarios.map(s=>bindings.find(b=>b.scenarioId===s.scenarioId)!);
  const payload={schema:1 as const,planDigest:plan.digest,treeDigest:source.treeDigest,bindings:canonical};
  return {...payload,digest:hash(payload)};
}
export function assertSddTrace(trace:SddTrace|undefined,decision:SddTraceDecision|undefined,source:OpenSpecPlanSource,context:ContextSnapshot,plan:Plan,tests:readonly string[]){
  if(!trace||decision?.status!=='approved'||decision.digest!==trace.digest||
    JSON.stringify(createSddTrace(trace.bindings,source,context,plan,tests))!==JSON.stringify(trace))
    throw new Error('Trazabilidad SDD no vigente o no aprobada.');
}
export function traceEvidence(trace:SddTrace,decision:SddTraceDecision,source:OpenSpecPlanSource,before:ContextSnapshot,after:ContextSnapshot,plan:Plan,tests:readonly string[],results:readonly TestResultRef[]){
  assertSddTrace(trace,decision,source,before,plan,tests);
  const requirements=sddRequirements(source,before);
  const rows=assessRequirementEvidence({requirements,bindings:trace.bindings,contextPaths:after.entries.map(e=>e.path),selectedTests:tests,testResults:results});
  return {digest:trace.digest,rows:rows.map(r=>{
    const requirement=requirements.find(q=>q.id===r.requirementId)!;
    return {...r,requirement:requirement.name,scenario:requirementTraceItems(requirement).find(s=>s.id===r.scenarioId)!.name,path:requirement.path,kind:requirementTraceItems(requirement).find(s=>s.id===r.scenarioId)!.kind,delta:requirement.delta,...(requirement.renamedTo?{renamedTo:requirement.renamedTo}:{})};
  })};
}
export type SddRequirementEvidence=ReturnType<typeof traceEvidence>;
