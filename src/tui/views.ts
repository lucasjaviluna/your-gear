import {safeText,windows,choices,type TuiSession} from './session.ts';
import {sections,settingsFields,fieldValue,canEdit,canInherit} from './settings-center.ts';
import {wizardChoices} from './wizard.ts';
import {ytkInstallBlockReason} from '../components/install.ts';

const shown=(value:unknown)=>value===null||value===undefined?'desconocido':safeText(String(value));
const list=(label:string,items:readonly string[])=>[label,...(items.length?items.map((v,i)=>'  '+(i+1)+'. '+safeText(v)):['  (ninguno)'])];
export function planLines(s:TuiSession):string[]{
  const lines=['PLAN Y VERIFICACIÓN'];
  if(s.assessment)lines.push('Ruta recomendada: '+s.assessment.recommendedRoute+' | confianza: '+s.assessment.confidence,
    ...list('Razones',s.assessment.reasons),...list('Áreas',s.assessment.affectedAreas),...list('Incógnitas de clasificación',s.assessment.unknowns));
  if(s.route)lines.push('Decisión de ruta: '+s.route.status+('route' in s.route?' / '+s.route.route:''));
  const p=s.plan;
  if(p){
    lines.push('', 'Plan v'+p.version+' · '+shown(s.planDecision?.status??'propuesto, no aprobado'),'Digest: '+p.digest,
      'Objetivo: '+safeText(p.objective),'Alcance: '+safeText(p.scope),...list('Pasos',p.steps),...list('Criterios de aceptación',p.acceptanceCriteria),
      ...list('Riesgos',p.risks),...list('Supuestos',p.assumptions),...list('Incógnitas',p.unknowns));
    if(p.evidenceRequirements)for(const [i,e] of p.evidenceRequirements.entries())lines.push('Criterio '+(i+1)+' · fuentes requeridas:',
      ...e.files.map(v=>'  Archivo: '+safeText(v)),...e.tests.map(v=>'  Test: '+safeText(v)));
    if(p.verificationTests)lines.push(...list('Pruebas seleccionadas',p.verificationTests));
  }else lines.push('Todavía no hay plan observado. Usá tui --plan o --run-task.');
  if(s.execution){lines.push('', 'Ejecución: '+s.execution.status);
    if(s.execution.status==='awaiting-verification')lines.push('Resumen del ejecutor (afirmación, no evidencia): '+safeText(s.execution.report.summary),
      'Bloqueos: '+s.execution.report.blockedCalls+' | errores de tools: '+s.execution.report.toolErrors);
    else lines.push(safeText(s.execution.reason));}
  if(s.tests.length)lines.push('', 'PRUEBAS OBSERVADAS',...s.tests.map(t=>safeText(t.path)+' · '+t.status+' · exit '+shown(t.exitCode)+(t.outputTruncated?' · salida truncada':'')));
  const v=s.verification;
  if(v){
    lines.push('', 'VERIFICACIÓN: '+v.status,'Alcance limitado a evidencia seleccionada; no certifica el repositorio.');
    if(v.reason)lines.push(safeText(v.reason));
    for(const c of v.criteria)lines.push('Criterio '+(c.index+1)+' · '+c.status+': '+safeText(p?.acceptanceCriteria[c.index]??'(sin plan observado)'),
      '  '+safeText(c.reason),'  Evidencia citada: '+c.evidenceIds.map(safeText).join(', '));
    for(const e of v.evidence)lines.push('  '+e.id+' '+e.kind+' '+safeText(e.path)+(e.status?' · '+e.status:''));
    const trace=v.requirementEvidence;
    if(trace){
      const ready=trace.rows.filter(row=>row.status==='ready-for-human-review').length;
      lines.push('', 'TRAZABILIDAD SDD · '+ready+'/'+trace.rows.length+' fuentes listas para revisión',
        'Disponibilidad de evidencia; no certifica cobertura semántica ni aceptación.',
        'Digest: '+safeText(trace.digest));
      for(const [i,row] of trace.rows.entries())lines.push(
        (i+1)+'. '+safeText(row.delta.toUpperCase())+' · '+safeText(row.requirement)+' · '+safeText(row.status),
        '  '+(row.kind==='operation'?'Operación: ':'Escenario: ')+safeText(row.scenario),
        ...(row.renamedTo?['  Destino: '+safeText(row.renamedTo)]:[]),
        '  Spec: '+safeText(row.path),
        ...row.files.map(path=>'  Archivo: '+safeText(path)),
        ...row.tests.map(path=>'  Test: '+safeText(path)),
        '  '+safeText(row.reason));
    }
  }
  return lines;
}
export function historyLines(s:TuiSession):string[]{
  const lines=['HISTORIAL · workspace actual','F5 actualizar | ↑↓ seleccionar | F6 detalle | F7 recuperar'];
  if(!s.history.length)lines.push('Sin workflows observados. F5 para consultar.');
  else{
    const start=Math.max(0,Math.min(s.historyIndex-3,s.history.length-7));
    lines.push('Selección '+(s.historyIndex+1)+' de '+s.history.length);
    for(let i=start;i<Math.min(start+7,s.history.length);i++){
      const row=s.history[i];lines.push((i===s.historyIndex?'> ':'  ')+row.stage+' · '+row.id+('effectsMayHaveOccurred' in row&&row.effectsMayHaveOccurred?' · posibles efectos':''));
    }
  }
  const record=s.workflow;
  if(record){
    lines.push('', 'DETALLE '+record.id,'Fase '+record.stage+' | cierre '+(record.complete?'registrado':'no registrado'),
      'Posibles efectos: '+(record.effectsMayHaveOccurred?'sí':'no registrados')+' · no prueba ausencia de cambios.',
      ...record.events.map(e=>e.seq+' '+('stage' in e?e.stage:e.metadata.kind+' '+safeText(JSON.stringify(e.metadata)))));
  }
  const d=s.draft;
  if(d){
    lines.push('', 'RECUPERACIÓN MANUAL '+d.id,
      'Seleccioná fuentes actuales. No se recuperan permisos ni comandos.',
      ...list('Contexto',d.context),...list('Pruebas',d.tests));
    if(d.step==='context')lines.push('Contexto: ingresar una ruta por vez; Enter vacío continúa.');
    if(d.step==='tests')lines.push('Pruebas: ingresar 1–3 archivos Node; Enter vacío continúa.');
    if(d.step==='remaining')lines.push('Describí solo el trabajo pendiente; Enter consulta reconciliación.');
    if(d.step==='ready'){
      lines.push('Pendiente: '+safeText(d.remaining),'Revisá reconciliación y efectos antes de iniciar.');
      if(s.reconciliation){
        const r=s.reconciliation;lines.push('Fase '+r.stage+' | posibles efectos '+(r.effectsMayHaveOccurred?'sí':'no registrados'),
          'Baseline: '+(r.baselineAvailable?'disponible':'ausente')+' | archivos no revisados: '+r.unreviewedBaselineFiles,
          ...r.files.map(f=>safeText(f.path)+' · '+f.status),
          'F8 inicia recuperación con nuevas aprobaciones; no es rollback ni replay.');
      }else lines.push('Sin reconciliación válida. Esc para volver a seleccionar.');
    }
  }else if(!record&&s.queries.history?.text&&!s.history.length)lines.push(s.queries.history.text);
  if(s.active)lines.push('Consulta activa…');
  return lines;
}
export function metricLines(s:TuiSession):string[]{
  const days=windows[s.windowIndex],lines=['MÉTRICAS · historial local del usuario',s.metricsDetail?'Detalle de una ejecución · F5 volver a la muestra':'Ventana: '+(days===null?'todos los archivos':days+' días'),
    ...(s.metricsDetail?[]:['↑↓ traza | Enter detalle | F5 actualizar','F6 ventana | F7 JSON | F8 OTLP local | F9 enviar OTLP'])];
  if(s.exportEditing)lines.push('Ingresá endpoint explícito /v1/metrics; el dominio pedirá aprobación.');
  const h=s.metrics;
  if(!h){lines.push(s.queries.metrics?.truncated?'[Inicio omitido por límite local]':'',s.queries.metrics?.text??'Sin consulta. F5 para cargar.');return lines;}
  const r=h.report;
  lines.push('Archivos: '+h.files.length+' | pendientes: '+h.pending+' | ilegibles: '+h.unreadable);
  if(!r){lines.push('Sin trazas legibles; no hay consumo observado.');return lines;}
  lines.push('Runs completos '+r.totals.complete+' | incompletos '+r.totals.incomplete+' | inválidos '+r.totals.invalid);
  if(!s.metricsDetail&&r.traces.length){
    const row=r.traces[s.metricsTraceIndex];
    if(row)lines.push('Traza '+(s.metricsTraceIndex+1)+'/'+r.traces.length+' · '+row.runId,'Estado: '+row.integrity+' · '+(row.mode??'?')+' · '+(row.requestStatus??'sin estado'));
  }
  const m=r.modelMetrics;
  lines.push('', 'MODELOS · cobertura '+m.includedRuns+' incluidos / '+m.excludedRuns+' excluidos');
  if(m.includedRuns){
    lines.push('Intentos '+m.total.attempts+' | tokens reportados '+shown(m.total.reportedTokens)+' | total '+shown(m.total.totalTokens),
      'Uso desconocido '+shown(m.total.unknownUsage)+' | intentos sin uso '+m.total.missingUsageAttempts);
    for(const row of m.byRoleAndModel)lines.push(row.operation+' · '+(row.model?safeText(row.model.provider+'/'+row.model.modelId):'modelo desconocido')+
      ' · '+row.attempts+' intentos · tokens '+shown(row.totalTokens));
  }else lines.push('Sin cobertura de modelos.');
  const w=r.workflowMetrics;
  lines.push('', 'WORKFLOWS · cobertura '+w.coveredRuns+' | legacy '+w.legacyRuns+' | excluidos '+w.excludedRuns);
  if(w.coveredRuns){
    lines.push('Resultados: '+Object.entries(w.requests).map(([k,v])=>k+' '+v).join(' | '),
      'Sin estado de solicitud '+w.noRequestRuns+' | exit no cero '+w.nonzeroExit,
      'Cleanup fallido '+w.cleanupFailed+' | incierto '+w.cleanupUncertain);
    for(const [k,row] of Object.entries(w.gates))lines.push('Gate '+k+' · '+row.count+' · '+shown(row.durationMs)+' ms · '+Object.entries(row.outcomes).map(([a,b])=>a+' '+b).join(' | '));
    for(const [k,row] of Object.entries(w.tools))lines.push('Tool '+k+' · '+Object.entries(row).map(([a,b])=>a+' '+b).join(' | '));
    for(const row of w.connectors.operations)lines.push(row.connector+' '+row.operation+' · '+row.count+' · '+shown(row.durationMs)+' ms · '+Object.entries(row.outcomes).filter(([,v])=>v).map(([k,v])=>k+' '+v).join(' | '));
    lines.push('Tests: '+Object.entries(w.tests).map(([k,v])=>k+' '+v).join(' | '),
      'Verificación: '+shown(w.verification.supported)+'/'+shown(w.verification.total)+' criterios respaldados (muestra).');
  }else lines.push('Sin cobertura schema 3.');
  lines.push('', 'TRAZAS DE LA MUESTRA');
  for(const [index,row] of r.traces.entries())lines.push((!s.metricsDetail&&index===s.metricsTraceIndex?'> ':'  ')+row.integrity+' · '+row.runId+' · '+(row.mode??'?')+' · '+(row.requestStatus??'sin estado')+(row.failureCode?' · '+row.failureCode:''));
  lines.push('Muestras históricas; no sumar períodos superpuestos ni inferir costes.');
  return lines;
}
export function wizardLines(s:TuiSession):string[]{
  const w=s.wizard;if(!w)return [];
  const d=s.doctor,steps=['welcome','auth','model','review','finish'];
  const lines=['FIRST RUN WIZARD · '+(steps.indexOf(w.step)+1)+'/5'];
  if(w.error)lines.push('ERROR: '+safeText(w.error));
  if(w.step==='welcome')return [...lines,'Bienvenido a Your Gear','Configuración de usuario: '+(d?.onboarding??'no consultada'),d?.onboarding==='configured'?'Se conservarán todas tus preferencias.':'No se escribe nada sin aprobar cada cambio.','Doctor offline: '+(d?d.summary.errors+' errores / '+d.summary.warnings+' avisos':'pendiente'),'Enter: continuar | Esc: omitir'];
  if(w.step==='auth'&&w.providerEditing)return [...lines,'VINCULAR PROVEEDOR API','Ingresá ID técnico del proveedor (p. ej. openai).','Enter: revisar autorización API facturable; F9: cancelar campo.','No se consulta ni se copia una clave. El proveedor general debe coincidir.'];
  if(w.step==='auth')return [...lines,'AUTENTICACIÓN','Modo efectivo: '+(d?.settings?.authMode??'desconocido'),'Proveedor API autorizado: '+safeText(d?.settings?.authentication?.boundProvider??'sin vínculo'),'API key: '+(d?.settings?.authMode==='api-key'?(d.settings.apiKeyConfigured?'presente, no verificada':'almacén no consultado / falta entorno'):'no requerida en suscripción'),'Pi: abrí pi en otra terminal y elegí /login → OpenAI → Sign in with ChatGPT.','F6: catálogo Pi o catálogo local API (sin inferencia).','F9: vincular un proveedor API explícito.','Seleccionado: '+(w.authChoice??'mantener modo efectivo'),'↑↓/←→ elegir modo | F8 revisar cambio (API facturable).','F7: guardar clave oculta del proveedor API vinculado (si hay almacén compatible). No ingreses claves en campos de modelo.','Estado catálogo: '+(d?.checks.find(c=>c.id==='catalog')?.status??'no verificado'),...(d?.checks.find(c=>c.id==='catalog')?.action?[safeText(d.checks.find(c=>c.id==='catalog')!.action!)]:[]),'Enter: continuar, incluso sin login verificado.'];
  if(w.step==='model'){
    const options=wizardChoices(d);
    return [...lines,'MODELO PREDETERMINADO',w.manual?'Ingresá identificador técnico (no credencial).':'Selección '+(w.index+1)+'/'+options.length+': '+safeText(options[w.index]?.label??'Automático'), 'F6: catálogo | F9: alternar ID manual',d?.modelCatalog?'Catálogo '+safeText(d.modelCatalog.provider)+' · '+d.modelCatalog.source+' · acceso no verificado':'Sin catálogo observado; ID manual disponible','El entorno y el proyecto pueden prevalecer.','Enter: revisar selección.'];
  }
  if(w.step==='review')return [...lines,'REVISAR CONFIGURACIÓN','Modelo solicitado: '+safeText(w.model??'Automático'),'Se crea config.json de usuario solo si no existe.','No cambia el modo de auth ya elegido, conectores ni telemetría.','Enter: solicitar aprobación exacta; Esc: omitir.'];
  const installBlocked=ytkInstallBlockReason();
  return [...lines,'CONFIGURACIÓN LOCAL PRESENTE','Enter: ir a Sesión (YTK opcional).',...(installBlocked?['Instalación YTK no disponible: '+installBlocked,'Podés continuar o revisar Settings (F7).']:[]),'Login y disponibilidad no certificados por el setup.','YTK Memory opcional · '+(s.doctor?.ytkComponent?.managed??'sin inventario'),...(s.componentPhase?['Instalación: '+s.componentPhase]:[]),...(s.componentInstall?.status==='installed'?['Binario publicado; registro/activación pendientes.']:[]),...(installBlocked?[]:['F8: instalar YTK (requiere aprobación); Enter: continuar sin instalar.']),'F9: configurar YTK para este workspace (crear o reutilizar).',...(s.componentRegistration?.status==='registered'?['Registro confirmado; probe MCP pendiente.']:[]),'F7: Settings (límites, telemetría, políticas y modelos).','F6: consultar catálogo; F5: Doctor offline.','Enter: ir a Sesión. Prueba inicial manual: Respondé hola y no uses herramientas.'];
}
export function settingsLines(s:TuiSession):string[]{
  if(s.wizard)return wizardLines(s);
  if(s.settingsCenter){
    const state=s.settingsCenter,section=sections[state.section],fields=settingsFields(state.section,s.doctor),field=state.editor?.field??fields[state.field];
    const lines=['SETTINGS CENTER · '+(state.section+1)+'/'+sections.length+' '+section.label];
    if(s.settingsError)lines.push('ERROR: '+safeText(s.settingsError));
    if(s.componentPhase&&field?.id==='component.ytk')lines.push('Instalación: '+s.componentPhase);
    if(field?.id==='component.registration'&&s.componentRegistration)lines.push('Última operación: '+safeText(s.componentRegistration.status)+' (resultado histórico de esta sesión)');
    if(!state.editor&&s.settingsError&&s.queries.settings?.text)lines.push(safeText(s.queries.settings.text.slice(-600)));
    if(section.label==='Diagnóstico'){
      const d=s.doctor;if(!d)return [...lines,'F5 para consultar Doctor.'];
      return [...lines,'Errores '+d.summary.errors+' | avisos '+d.summary.warnings,...d.checks.flatMap(row=>['['+row.status+'] '+safeText(row.message),...(row.action?[safeText(row.action)]:[])])];
    }
    if(!field)return [...lines,'No hay opciones disponibles.'];
    const info=fieldValue(field,s.doctor);
    const role=section.label==='Modelos'?s.doctor?.settings?.roles.find(r=>r.role===(field.id==='provider'?'default':field.id.split('.')[1])):undefined;
    lines.push((state.editor?'EDITAR':'Opción '+(state.field+1)+'/'+fields.length)+': '+safeText(field.label),(role?.status==='error'?'Candidato (bloqueado): ':'Efectivo: ')+safeText(info.value),'Origen: '+safeText(info.source));
    if(info.stored!==undefined)lines.push('Guardado ('+(field.targetScope==='project'?'proyecto':'usuario')+'): '+safeText(info.stored));
    if(section.label==='Telemetría'){
      const status=s.doctor?.checks.find(c=>c.id==='telemetry');
      if(status)lines.push('Telemetría efectiva: '+safeText(status.message));
      lines.push('Vista Métricas: consulta local, selección de traza, exportación JSON/OTLP con gate para envío.');
    }
    if(section.label==='Workflows')lines.push('Ruta inicial solo al reabrir TUI sin flags; direct/auto/plan. Task/SDD, contexto y permisos siguen explícitos.');
    if(section.label==='Apariencia')lines.push('Título y color se aplican al reabrir; NO_COLOR prevalece.');
    if(section.label==='Modelos'){
      const a=s.doctor?.settings?.authentication;
      if(a)lines.push('Auth: '+a.mode+' | vínculo API: '+safeText(a.boundProvider??'ninguno'));
      if(role?.status==='error')lines.push('Ruta bloqueada: '+(role.failureCode??'configuración inválida'));
      if(s.doctor?.modelCatalog){const m=s.doctor.modelCatalog;lines.push('Catálogo '+safeText(m.provider)+' · '+m.source+' · '+m.total+' IDs'+(m.truncated?' (lista acotada)':'')+' · acceso no verificado');}
      else lines.push('F6 consulta catálogo; ID manual si no está disponible.');
    }
    if(info.override)lines.push('Una capa superior prevalece; editar este ámbito no cambia ese override.');
    if(section.label==='Resiliencia'||section.label==='Tokens'){
      const limits=s.doctor?.checks.find(c=>c.id==='limits');
      if(limits?.status==='error')lines.push('Límites efectivos inválidos: la ejecución queda bloqueada. Revisá valores y overrides.');
      if(section.label==='Tokens')lines.push('Uso desconocido con presupuesto activo: cancela. No es un límite duro de facturación.');
    }
    if(info.status)lines.push('Registro: '+safeText(info.status)+' · salud no verificada');
    if(!state.editor){const start=Math.max(0,Math.min(state.field-1,fields.length-3));lines.push('Opciones cercanas:',...fields.slice(start,start+3).map((f,i)=>(start+i===state.field?'> ':'  ')+safeText(f.label)));}
    if(field.editor==='portable'&&!state.editor&&s.queries.settings?.text)lines.push('Resultado local:',safeText(s.queries.settings.text.slice(-16000)));
    lines.push('Ámbito: '+(field.targetScope==='project'?'proyecto actual':field.scope)+' | aplica: '+field.apply,safeText(field.description));
    if(state.editor){
      const e=state.editor;
      if(e.choices.length)lines.splice(2,0,'Selección '+(e.index+1)+'/'+e.choices.length+': '+safeText(e.choices[e.index]),'Flechas para cambiar; Enter revisa.');
      else lines.push(field.editor==='runtime-pair'?'Ingresá base,tope en ms (ej. 250,5000), o inherit por valor. Enter revisa ambos juntos.':'Ingresá un valor; Enter revisa.');
      if(canInherit(field))lines.push('F8: quitar preferencia de usuario (heredar). Revisá el default efectivo.');
      if(field.editor==='model'&&e.choices.length)lines.push('F9: identificador manual.');
      if(field.constraints!==undefined)lines.push('Restricciones: '+safeText(JSON.stringify(field.constraints)));
      lines.push('Esc: cancelar edición. Se mantiene el gate de aprobación.');
    }else lines.push(canEdit(field)?'Enter: editar o ejecutar acción del ámbito seleccionado.':'Informativo: '+field.editor+' (no editable en este corte).','←→ sección | ↑↓ opción | F5 actualizar | F6 catálogo');
    return lines;
  }
  const lines=['CONFIGURACIÓN · usuario y entorno','F5 doctor offline | F6 catálogo | F7 Settings Center | F9 Wizard'];
  if(s.preferencesEditing)lines.push('Ingresá array JSON: ["model","planner","MODEL_ID"], ["provider","openai"],',
    '["connector","mcp","off"] o ["model","planner","--inherit"]. Se pedirá aprobación.');
  const d=s.doctor;
  if(d){
    lines.push('Errores '+d.summary.errors+' | avisos '+d.summary.warnings+' | no verificados '+d.summary.notChecked);
    for(const row of d.checks)lines.push('['+row.status+'] '+row.id+' · '+safeText(row.message),...(row.action?['  '+safeText(row.action)]:[]));
    for(const role of d.settings?.roles??[])lines.push(role.role+' · '+role.status+' · '+shown(role.provider)+'/'+shown(role.model)+' · origen '+shown(role.modelSource));
    if(d.runtime){lines.push('','PREFERENCIAS RUNTIME · usuario');for(const row of d.runtime)lines.push(row.key+' · '+(row.status==='invalid'?'inválido':shown(row.value===null?'sin límite':String(row.value)))+' · origen '+row.source+' · '+row.apply);}
    if(d.availableModels)lines.push(...list('Catálogo '+(d.modelCatalog?.source??'Pi')+' · '+safeText(d.modelCatalog?.provider??'openai')+' · acceso no verificado',d.availableModels));
  }else if(s.queries.settings?.text)lines.push(s.queries.settings.truncated?'[Inicio omitido por límite local]':'',s.queries.settings.text);
  else lines.push('F5 para consultar preferencias y diagnóstico.');
  return lines;
}
export function gateTitle(s:TuiSession){
  const g=s.gate;if(!g)return '';
  const titles={route:'Elegir estrategia',context:'Revisar contexto',plan:'Revisar plan',execution:'Autorizar ejecución',tool:'Autorizar operación',test:'Ejecutar prueba',
    disclosure:'Revisar envío de evidencia', 'final-review':'Aceptación final',recovery:'Recuperación vinculada',connector:'Autorizar conector',
    preference:'Cambiar preferencias',export:'Exportar al colector',generic:'Revisar operación'};
  return 'REVISIÓN #'+g.id+' · '+(g.kind==='secret'?'Entrada secreta':g.spec?titles[g.spec.kind]:g.kind);
}
export function gateChoiceLine(s:TuiSession){
  const opts=s.gate&&choices(s.gate);
  if(!opts)return undefined;
  return (s.gateArmed?'Confirmar: ':'Elegir ←/→: ')+opts[s.gateChoice].label+' ('+(s.gateChoice+1)+'/'+opts.length+')';
}
