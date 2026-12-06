import { createHash } from 'node:crypto';

export type RequirementDelta = 'added'|'modified'|'removed'|'renamed';
export type OpenSpecScenario = { id:string; name:string; body:string };
export type OpenSpecRequirement = { id:string; path:string; delta:RequirementDelta; name:string; body:string; scenarios:OpenSpecScenario[]; renamedTo?:string };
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

const headingName=(value:string)=>value.replace(/[ \t]+#+[ \t]*$/,'').trim();
function nameOf(value:string){
  const name=headingName(value);
  if(!name||name.includes('\x60'))throw new Error('Nombre de Requirement OpenSpec no admitido.');
  return name;
}
function removalName(line:string){
  const match=/^\s*[-*+]\s+(\x60?)###\s*Requirement:\s*(.+?)\1\s*$/i.exec(line);
  return match?nameOf(match[2]):undefined;
}
function renameLine(line:string){
  const match=/^\s*(?:[-*+]\s*)?(FROM|TO):\s*(\x60?)###\s*Requirement:\s*(.+?)\2\s*$/.exec(line);
  return match?{side:match[1],name:nameOf(match[3])}:undefined;
}

/** Conservative delta reader for the reviewed OpenSpec 2.2.0 subset.
 * REMOVED and RENAMED are operations, not invented behavioral scenarios. */
export function parseOpenSpecRequirements(change:string,files:readonly OpenSpecSpecInput[]):OpenSpecRequirement[] {
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(change) || files.length<1 || files.length>8) throw new Error('Selección de specs OpenSpec inválida.');
  const seenPaths=new Set<string>(),output:OpenSpecRequirement[]=[];
  for(const file of files) {
    if(!validSpecPath(file.path,change) || seenPaths.has(file.path) || Buffer.byteLength(file.content)>8000 || file.content.includes('\0'))
      throw new Error('Spec fuera del change, duplicada, no textual o demasiado grande.');
    seenPaths.add(file.path);
    const initial=output.length;
    let delta:RequirementDelta|undefined,current:OpenSpecRequirement|undefined,scenario:OpenSpecScenario|undefined;
    let pendingRename:string|undefined,fence:{marker:string;length:number}|undefined;
    const create=(kind:RequirementDelta,name:string,renamedTo?:string):OpenSpecRequirement=>({
      id:digest(JSON.stringify([file.path,kind,name])),path:file.path,delta:kind,name,body:'',scenarios:[],
      ...(renamedTo===undefined?{}:{renamedTo}),
    });
    const append=(line:string)=>{if(scenario)scenario.body+=(scenario.body?'\n':'')+line;else if(current)current.body+=(current.body?'\n':'')+line;};
    const flushScenario=()=>{if(scenario&&current){scenario.body=normalize(scenario.body);if(!scenario.body)throw new Error('Escenario OpenSpec vacío.');current.scenarios.push(scenario);scenario=undefined;}};
    const flushRequirement=()=>{flushScenario();if(current){current.body=normalize(current.body);if((current.delta==='added'||current.delta==='modified')&&!current.scenarios.length)throw new Error('Requirement OpenSpec sin escenarios.');output.push(current);current=undefined;}};
    const closeSection=()=>{flushRequirement();if(pendingRename!==undefined)throw new Error('RENAMED OpenSpec sin pareja FROM/TO.');};
    const lines=file.content.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split('\n');
    if(lines[0]?.trim()==='---')throw new Error('Frontmatter en delta OpenSpec no admitido.');
    for(const line of lines) {
      const fenceMatch=/^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(line);
      if(fence){
        append(line);
        if(fenceMatch&&fenceMatch[1][0]===fence.marker&&fenceMatch[1].length>=fence.length&&!fenceMatch[2].trim())fence=undefined;
        continue;
      }
      if(fenceMatch){fence={marker:fenceMatch[1][0],length:fenceMatch[1].length};append(line);continue;}
      const trimmed=line.trim(),header=headingName(trimmed);
      const section=/^##\s*(ADDED|MODIFIED|REMOVED|RENAMED)\s+Requirements$/i.exec(header);
      if(section){closeSection();delta=deltaByHeading[section[1].toUpperCase()];continue;}
      if(/^#{1,2}(?:\s|$)/.test(header)){closeSection();delta=undefined;continue;}
      if(delta==='renamed'){
        const pair=renameLine(line);
        if(pair){
          if(pair.side==='FROM'){if(pendingRename!==undefined)throw new Error('RENAMED OpenSpec sin pareja FROM/TO.');pendingRename=pair.name;}
          else{
            if(pendingRename===undefined||pendingRename===pair.name)throw new Error('RENAMED OpenSpec sin pareja válida FROM/TO.');
            output.push(create('renamed',pendingRename,pair.name));pendingRename=undefined;
          }
          continue;
        }
        if(trimmed)throw new Error('Formato RENAMED OpenSpec no admitido.');
        continue;
      }
      if(delta!=='removed'&&removalName(line))throw new Error('Eliminación fuera de sección REMOVED.');
      if(renameLine(line))throw new Error('Renombre fuera de sección RENAMED.');
      const removed=delta==='removed'?removalName(line):undefined;
      if(removed!==undefined){flushRequirement();output.push(create('removed',removed));continue;}
      const requirement=/^###\s*Requirement:\s*(.+)$/i.exec(header);
      if(requirement){flushRequirement();if(!delta)throw new Error('Requirement fuera de una sección delta reconocida.');
        current=create(delta,nameOf(requirement[1]));continue;}
      const scenarioHeading=/^####\s+Scenario:\s*(.+)$/i.exec(header);
      if(scenarioHeading){if(!current)throw new Error('Scenario sin Requirement OpenSpec.');flushScenario();
        const name=headingName(scenarioHeading[1]);if(!name)throw new Error('Nombre de Scenario vacío.');
        scenario={id:digest(JSON.stringify([current.id,name])),name,body:''};continue;}
      if(/^#{3,4}\s*(?:Requirement|Scenario)\s*:/i.test(header)|| (delta==='removed'&&/^\s*[-*+]\s+.*###\s*Requirement:/i.test(line)))
        throw new Error('Formato de Requirement/Scenario OpenSpec no admitido.');
      append(line);
    }
    if(fence)throw new Error('Bloque de código OpenSpec sin cierre.');
    closeSection();
    if(output.length===initial)throw new Error('Spec sin operaciones delta reconocidas.');
  }
  const ids=new Set<string>();
  for(const requirement of output)for(const item of [requirement,...requirement.scenarios]){
    if(ids.has(item.id))throw new Error('Identificadores de Requirement/Scenario duplicados.');ids.add(item.id);
  }
  const renameTargets=new Set<string>();
  for(const r of output.filter(r=>r.delta==='renamed')){
    const key=JSON.stringify([r.path,r.renamedTo]);
    if(renameTargets.has(key)||output.some(other=>other.path===r.path&&other.delta==='renamed'&&other.name===r.renamedTo))
      throw new Error('RENAMED OpenSpec ambiguo o encadenado.');
    renameTargets.add(key);
  }
  return output;
}

/** Use stable operation IDs for removals/renames without fabricating scenarios.
 * A removal with authored scenarios keeps them as additional evidence rows. */
export function requirementTraceItems(requirement:OpenSpecRequirement){
  const scenarios=requirement.scenarios.map(s=>({id:s.id,name:s.name,kind:'scenario' as const}));
  if(requirement.delta==='removed'||requirement.delta==='renamed'){
    const name=requirement.delta==='removed'?'Eliminación: '+requirement.name:'Renombre: '+requirement.name+' → '+requirement.renamedTo;
    return [{id:digest(JSON.stringify([requirement.id,'operation',requirement.renamedTo??null])),name,kind:'operation' as const},...scenarios];
  }
  return scenarios;
}

/** Evidence availability is a traceability aid only; it never claims semantic coverage or acceptance. */
export function assessRequirementEvidence(input:{requirements:readonly OpenSpecRequirement[];bindings:readonly ScenarioEvidenceBinding[];
  contextPaths:readonly string[];selectedTests:readonly string[];testResults:readonly TestResultRef[]}):RequirementEvidenceReadiness[] {
  const scenarios=input.requirements.flatMap(requirement=>requirementTraceItems(requirement).map(item=>({requirementId:requirement.id,scenarioId:item.id})));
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
