export const routes = ['simple', 'task', 'sdd', 'clarify'] as const;
export type Route = typeof routes[number];
export type EvaluationCase = { id: string; request: string; expected: Route };
export type Outcome = { expected: Route; actual: Route | null };

export function isRoute(value: unknown): value is Route {
  return routes.some(route => route === value);
}

export function validateCases(value: unknown): EvaluationCase[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('Fixture vacía o inválida.');
  const ids = new Set<string>();
  return value.map(item => {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id) ||
        typeof item.request !== 'string' || !item.request.trim() || item.request.length > 20000 ||
        !isRoute(item.expected)) throw new Error('Caso inválido o ID duplicado.');
    ids.add(item.id);
    return { id: item.id, request: item.request, expected: item.expected };
  });
}

export function summarize(outcomes: readonly Outcome[]) {
  const byRoute = Object.fromEntries(routes.map(route => [route, {
    total: 0, correct: 0, failures: 0
  }])) as Record<Route, { total: number; correct: number; failures: number }>;
  let correct = 0, failures = 0, riskyUnderclassifications = 0;
  let missedClarifications = 0, taskUnderclassifications = 0;
  for (const { expected, actual } of outcomes) {
    const bucket = byRoute[expected];
    bucket.total++;
    if (actual === null) { failures++; bucket.failures++; continue; }
    if (actual === expected) { correct++; bucket.correct++; }
    if (expected === 'sdd' && (actual === 'simple' || actual === 'task')) riskyUnderclassifications++;
    if (expected === 'task' && actual === 'simple') taskUnderclassifications++;
    if (expected === 'clarify' && actual !== 'clarify') missedClarifications++;
  }
  return { correct, total: outcomes.length, failures, riskyUnderclassifications,
    taskUnderclassifications, missedClarifications, accuracy: outcomes.length ? correct / outcomes.length : null, byRoute };
}

export type EvaluationModel = {provider:string;modelId:string;authMode:'pi-subscription'|'api-key'};
export type CaseObservation = Outcome & {id:string;model:EvaluationModel|null;elapsedMs:number};
type Invocation = {status:number|null;stdout:string;stderr:string;error?:unknown};

// Use only the application's selected-model diagnostic. Do not keep model output,
// raw stderr, prompts or environment variables in the evidence report.
export function observeCase(item:EvaluationCase,result:Invocation,elapsedMs:number):CaseObservation {
  const lines=result.stderr.split(/\r?\n/).filter(line=>/^Your Gear: [^ ]+ \((?:pi-subscription|api-key)\)$/.test(line));
  const match=lines.length===1?/^Your Gear: ([A-Za-z0-9][A-Za-z0-9._+-]{0,63})\/([A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}) \((pi-subscription|api-key)\)$/.exec(lines[0]):null;
  const model:EvaluationModel|null=match&&!match[2].includes('://')?{
    provider:match[1],modelId:match[2],authMode:match[3] as EvaluationModel['authMode']
  }:null;
  let actual:Route|null=null;
  if(!result.error&&result.status===0&&model){
    try {
      const assessment=JSON.parse(result.stdout);
      if(assessment?.source==='llm'&&isRoute(assessment.recommendedRoute))actual=assessment.recommendedRoute;
    }catch{/* invalid response remains a failed case */}
  }
  return {id:item.id,expected:item.expected,actual,model,elapsedMs};
}

export function evaluationReport(cases:readonly EvaluationCase[],observations:readonly CaseObservation[],
  candidate:{version:string;entrySha256:string;fixtureSha256:string;nodeVersion:string;platform:string;arch:string}){
  if(cases.length!==28||routes.some(route=>cases.filter(c=>c.expected===route).length!==7)||
    observations.length!==cases.length||new Set(cases.map(c=>c.id)).size!==cases.length||
    observations.some((row,i)=>row.id!==cases[i].id||row.expected!==cases[i].expected||
      (row.actual!==null&&!isRoute(row.actual))||!Number.isFinite(row.elapsedMs)||row.elapsedMs<0))
    throw new Error('La evidencia del clasificador debe cubrir los 28 casos exactos en orden.');
  const summary=summarize(observations);
  const identities=new Set(observations.filter(o=>o.model!==null).map(o=>JSON.stringify(o.model)));
  const sameModel=identities.size===1&&observations.every(o=>o.model!==null);
  return {schema:1,candidate,model:sameModel?observations[0].model:null,sameModel,cases:observations,
    summary,status:summary.correct===28&&summary.failures===0&&sameModel?'passed':'needs-review',
    note:'Resultado observado de casos sintéticos; no es aceptación humana ni certificación del paquete.'};
}
