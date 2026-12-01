import { createHash } from 'node:crypto';

export type RequirementDelta = 'added'|'modified'|'removed'|'renamed';
export type OpenSpecScenario = { id:string; name:string; body:string };
export type OpenSpecRequirement = { id:string; path:string; delta:RequirementDelta; name:string; body:string; scenarios:OpenSpecScenario[] };
export type OpenSpecSpecInput = { path:string; content:string };
export type ScenarioEvidenceBinding = { scenarioId:string; files:string[]; tests:string[] };
export type TestResultRef = { path:string; status:'exit-zero'|'failed'|'error'|'skipped'|'stale'; exitCode:number|null; outputTruncated:boolean };
export type RequirementEvidenceReadiness = {
  scenarioId:string;
  requirementId:string;
  status:'unmapped'|'selection-incomplete'|'test-not-run'|'test-failed'|'ready-for-human-review';
  files:string[];
  tests:string[];
  reason:string;
};

const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
const normalize=(value:string)=>value.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).join('\n');
const deltaByHeading:Record<string,RequirementDelta>={ADDED:'added',MODIFIED:'modified',REMOVED:'removed',RENAMED:'renamed'};

function validSpecPath(path:string,change:string):boolean {
  return path.length<=512 && !path.includes('\\') &&
    new RegExp('^openspec/changes/'+change+'/specs/(?:[a-z0-9]+(?:-[a-z0-9]+)*/)+spec\\.md$').test(path);
}

/** Parses requirement/scenario headings only; prose is preserved as data and never treated as policy. */
export function parseOpenSpecRequirements(change:string,files:readonly OpenSpecSpecInput[]):OpenSpecRequirement[] {
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(change) || files.length<1 || files.length>8) throw new Error('Selección de specs OpenSpec inválida.');
  const seenPaths=new Set<string>(),output:OpenSpecRequirement[]=[];
  for(const file of files) {
    if(!validSpecPath(file.path,change) || seenPaths.has(file.path) || Buffer.byteLength(file.content)>8000 || file.content.includes('\0'))
      throw new Error('Spec fuera del change, duplicada, no textual o demasiado grande.');
    seenPaths.add(file.path);
    let delta:RequirementDelta|undefined;
    let current:OpenSpecRequirement|undefined;
    let scenario:OpenSpecScenario|undefined;
    const flushScenario=()=>{if(scenario&&current){scenario.body=normalize(scenario.body);if(!scenario.body)throw new Error('Escenario OpenSpec vacío.');current.scenarios.push(scenario);scenario=undefined;}};
    const flushRequirement=()=>{flushScenario();if(current){current.body=normalize(current.body);if(!current.scenarios.length)throw new Error('Requirement OpenSpec sin escenarios.');output.push(current);current=undefined;}};
    for(const line of file.content.split(/\r?\n/)) {
      const section=/^##\s+(ADDED|MODIFIED|REMOVED|RENAMED) Requirements\s*$/i.exec(line.trim());
      if(section){flushRequirement();delta=deltaByHeading[section[1].toUpperCase()];continue;}
      if(/^##\s+/.test(line.trim())){flushRequirement();delta=undefined;continue;}
      const requirement=/^###\s+Requirement:\s*(.+?)\s*$/.exec(line.trim());
      if(requirement){flushRequirement();if(!delta)throw new Error('Requirement fuera de una sección delta reconocida.');
        const name=requirement[1].trim();
        current={id:digest(JSON.stringify([file.path,delta,name])),path:file.path,delta,name,body:'',scenarios:[]};continue;}
      const scenarioHeading=/^####\s+Scenario:\s*(.+?)\s*$/.exec(line.trim());
      if(scenarioHeading){if(!current)throw new Error('Scenario sin Requirement OpenSpec.');flushScenario();
        const name=scenarioHeading[1].trim();scenario={id:digest(JSON.stringify([current.id,name])),name,body:''};continue;}
      if(scenario)scenario.body+=(scenario.body?'\n':'')+line;
      else if(current)current.body+=(current.body?'\n':'')+line;
    }
    flushRequirement();
  }
  if(!output.length)throw new Error('Las specs seleccionadas no contienen Requirements con escenarios reconocidos.');
  const ids=new Set<string>();
  for(const requirement of output)for(const item of [requirement,...requirement.scenarios]){
    if(ids.has(item.id))throw new Error('Identificadores de Requirement/Scenario duplicados.');ids.add(item.id);
  }
  return output;
}

/** Evidence availability is a traceability aid only; it never claims semantic coverage or acceptance. */
export function assessRequirementEvidence(input:{requirements:readonly OpenSpecRequirement[];bindings:readonly ScenarioEvidenceBinding[];
  contextPaths:readonly string[];selectedTests:readonly string[];testResults:readonly TestResultRef[]}):RequirementEvidenceReadiness[] {
  const scenarios=input.requirements.flatMap(requirement=>requirement.scenarios.map(scenario=>({requirementId:requirement.id,scenarioId:scenario.id})));
  const scenarioIds=new Set(scenarios.map(item=>item.scenarioId)),bindingMap=new Map<string,ScenarioEvidenceBinding>();
  for(const binding of input.bindings){
    if(!scenarioIds.has(binding.scenarioId) || bindingMap.has(binding.scenarioId) ||
      !binding.files.length || !binding.tests.length || new Set(binding.files).size!==binding.files.length || new Set(binding.tests).size!==binding.tests.length)
      throw new Error('Mapeo de evidencia de escenarios inválido o duplicado.');
    bindingMap.set(binding.scenarioId,binding);
  }
  const context=new Set(input.contextPaths),selected=new Set(input.selectedTests),results=new Map(input.testResults.map(result=>[result.path,result]));
  return scenarios.map(({scenarioId,requirementId})=>{
    const binding=bindingMap.get(scenarioId);
    if(!binding)return {scenarioId,requirementId,status:'unmapped',files:[],tests:[],reason:'No hay una asociación explícita escenario/evidencia.'};
    if(binding.files.some(path=>!context.has(path)) || binding.tests.some(path=>!selected.has(path)))
      return {scenarioId,requirementId,status:'selection-incomplete',files:binding.files,tests:binding.tests,reason:'La evidencia requerida no está en el contexto o selección de tests aprobados.'};
    if(binding.tests.some(path=>!results.has(path)))
      return {scenarioId,requirementId,status:'test-not-run',files:binding.files,tests:binding.tests,reason:'Una o más pruebas asociadas no produjeron resultado en este workflow.'};
    const valid=binding.tests.every(path=>{const result=results.get(path)!;return result.status==='exit-zero'&&result.exitCode===0&&!result.outputTruncated;});
    if(!valid)return {scenarioId,requirementId,status:'test-failed',files:binding.files,tests:binding.tests,reason:'Una o más pruebas asociadas fallaron, se omitieron o se truncó su resultado.'};
    return {scenarioId,requirementId,status:'ready-for-human-review',files:binding.files,tests:binding.tests,reason:'Las fuentes seleccionadas están disponibles; su relevancia y suficiencia requieren revisión humana.'};
  });
}
