import {safeText,type BufferView,type TranscriptTurn,type TuiSession} from './session.ts';
import type {ApplicationResult} from '../application-ports.ts';

/** Renderer-independent read model. It has no submit, approve, tool or model authority. */
function resultLine(result:ApplicationResult,failureCode?:string){
  return 'Resultado: '+(result.requestStatus??'sin estado de solicitud')+' · exit '+result.exitCode+
    (failureCode?' · '+safeText(failureCode):'')+
    (result.cleanupFailed||result.cleanupUncertain?' · Revisar cleanup antes de retomar.':'');
}
function buffer(label:string,value:BufferView){
  return value.text||value.truncated?[label,...(value.truncated?['[Inicio omitido por límite local]']:[]),value.text,'']:[];
}
function turn(value:TranscriptTurn){
  return ['Tú',value.prompt,'',...buffer('Executor · texto observado',value.executor),...buffer('Your Gear · respuesta',value.output),resultLine(value.result,value.failureCode),''];
}
export function conversationProjection(session:TuiSession){
  const o=session.observation;
  const lines:string[]=[];
  if(session.transcriptOmitted)lines.push('['+session.transcriptOmitted+' solicitudes anteriores omitidas por límite local]','');
  for(const previous of session.transcript)lines.push(...turn(previous));
  if(!session.lastPrompt)lines.push('Escribí una solicitud para comenzar.','Cada envío inicia una nueva invocación; historial solo visual.');
  else{
    lines.push('Tú',session.lastPrompt,'');
    if(session.showDiagnostics)lines.push(...buffer('Diagnóstico',session.diagnostic),...o.timeline);
    else lines.push(...buffer('Executor · texto observado',session.executorOutput),...buffer('Your Gear · respuesta',session.output));
    if(session.result)lines.push(resultLine(session.result,o.failureCode));
    else if(session.active)lines.push(session.cancelling?'Cancelando · esperando cierre real…':'Trabajando…');
  }
  const assessment=session.assessment;
  const plan=session.plan;
  const classification=assessment?'Clasificación: '+assessment.recommendedRoute+' ('+assessment.confidence+')':'Clasificación: no observada';
  const planStatus=plan?'Plan v'+plan.version+' · '+plan.steps.length+' pasos · '+(session.planDecision?.status??'propuesto'):'Plan: no observado';
  const memory=session.doctor?.ytkComponent?.registration;
  const tokens=o.attempts===0||o.reportedTokens===null?'?':String(o.reportedTokens);
  const partial=o.unknownUsage>0||o.missingUsage>0||o.gap;
  const task=[classification,planStatus].join(' | ');
  const status=[session.cancelling?'Cancelando':session.active?(o.phase??o.role??'Ejecutando'):'Listo',
    'Tokens reportados: '+tokens+(partial?' (parcial)':''),
    o.model?safeText(o.model):'Modelo no observado',
    'YTK config: '+(memory??'sin consultar')].join(' | ');
  return {lines,task,status};
}
