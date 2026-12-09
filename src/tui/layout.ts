import {truncateToWidth,visibleWidth,wrapTextWithAnsi} from '@earendil-works/pi-tui';
import {planLines,historyLines,metricLines,settingsLines,gateTitle,gateChoiceLine} from './views.ts';
import {safeText,views,type TuiSession} from './session.ts';
import {conversationProjection} from './conversation.ts';
import {paletteMatches} from './palette.ts';

export const MIN_COLS=40,MIN_ROWS=12;
const graphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'});
export function terminalTitle(value:string|undefined){
  return value&&value.length<=40&&safeText(value)===value&&!value.includes('\n')?value:'YOUR GEAR';
}
export function usableViewport(width:number,height:number){return width>=MIN_COLS&&height>=MIN_ROWS;}
/** Gate lines never use word wrapping that drops whitespace. Preserve all
 * characters in escaped form, including line breaks, until explicit scrolling. */
export function gateLines(text:string,width:number){
  const lines:string[]=[];
  for(const line of safeText(text.replaceAll('\\','\\\\')).split('\n')){
    let row='',used=0;
    for(const {segment} of graphemes.segment(line)){
      const n=visibleWidth(segment);
      if(used+n>width&&row){lines.push(row);row='';used=0;}
      row+=segment;used+=n;
    }
    lines.push(row);
  }
  return lines;
}
type Options={title:string;workspace:string;inputLine:string;offset?:number;gateOffset?:number;color?:boolean;conversation?:boolean;editorLines?:readonly string[];paletteInput?:string};
const fit=(text:string,width:number)=>truncateToWidth(text,Math.max(0,width),'');
const pad=(text:string,width:number)=>{const x=fit(text,width);return x+' '.repeat(Math.max(0,width-visibleWidth(x)));};
const labels={session:'Sesión',plan:'Plan',history:'Historial',metrics:'Métricas',settings:'Config'};
export function shellContent(session:TuiSession,width:number){
  const o=session.observation,wide=width>=100&&!session.wizard,nav=wide?16:0,inspector=wide?26:0;
  const center=wide?width-nav-inspector-6:width;
  const lines:string[]=[];
  if(session.view==='session'){
    lines.push('FASE: '+(o.phase??'sin solicitud')+(session.cancelling?' / cancelando':''),
      'Fases observadas: '+(o.phases.join(' > ')||'ninguna'),
      'F6 alterna diagnóstico / timeline','');
    if(!wide)lines.push('Rol: '+(o.role??'-')+' | intentos: '+o.attempts,'Tokens reportados: '+(o.reportedTokens??'?')+' | uso desconocido: '+o.unknownUsage,'');
    if(session.launch.prefix.length)lines.push('Opciones de inicio: '+safeText(session.launch.prefix.join(' ')),'');
    if(o.workflowId)lines.push('Workflow: '+o.workflowId);
    if(o.parentWorkflowId)lines.push('Recupera: '+o.parentWorkflowId);
    if(session.lastPrompt)lines.push('TÚ: '+session.lastPrompt,'');
    if(session.showDiagnostics){
      lines.push('DIAGNÓSTICO',session.diagnostic.truncated?'[Inicio omitido por límite local]':'',session.diagnostic.text||'(sin diagnóstico)');
    }else{
      lines.push('TIMELINE · últimas 120 observaciones',...o.timeline,'');
      if(session.executorOutput.text)lines.push('EXECUTOR · texto observado',session.executorOutput.truncated?'[Inicio omitido por límite local]':'',session.executorOutput.text,'');
      lines.push('RESPUESTA',
        session.output.truncated?'[Inicio omitido por límite local]':'',session.output.text||'(sin respuesta)');
    }
    if(session.result)lines.push('', 'RESULTADO: '+(session.result.requestStatus??'sin estado de solicitud')+' · exit '+session.result.exitCode,
      ...(o.failureCode?['Fallo: '+o.failureCode]:[]),...(session.result.cleanupFailed||session.result.cleanupUncertain?['Revisar cleanup y workspace status antes de retomar.']:[]));
  }else if(session.view==='plan')lines.push(...planLines(session));
  else if(session.view==='history')lines.push(...historyLines(session));
  else if(session.view==='metrics')lines.push(...metricLines(session));
  else lines.push(...settingsLines(session));
  return {wide,nav,inspector,center,lines:wrapTextWithAnsi(lines.join('\n'),Math.max(1,center))};
}
export function renderShell(session:TuiSession,columns:number,rows:number,options:Options){
  const width=Math.max(1,Math.min(240,Math.floor(columns))),height=Math.max(1,Math.min(100,Math.floor(rows)));
  const paint=(s:string,code:number)=>options.color?'\x1b['+code+'m'+s+'\x1b[0m':s;
  if(!usableViewport(width,height))return {lines:[fit('Terminal pequeña. Ampliá o Ctrl+C.',width),...(height>1?[fit('No se aceptan decisiones en este tamaño.',width)]:[])],offset:0,maxOffset:0};
  const header=fit(terminalTitle(options.title)+' | '+safeText(options.workspace).replaceAll('\n','\\n')+' | '+session.launch.mode,width);
  const sep='-'.repeat(width);
  if(session.gate){
    const lines=gateLines(session.gate.description,width-4),page=height-7;
    const maxOffset=Math.max(0,lines.length-page),offset=Math.max(0,Math.min(maxOffset,options.gateOffset??0));
    const content=Array.from({length:page},(_,i)=>'| '+pad(lines[offset+i]??'',width-4)+' |');
    return {lines:[paint(header,36),paint(fit(gateTitle(session),width),33),
      sep,...content,sep,fit('Vista '+(offset+1)+'-'+Math.min(lines.length,offset+page)+' / '+lines.length+' · PgUp/PgDn',width),
      fit((gateChoiceLine(session)??options.inputLine)+(offset<maxOffset?' · revisar hasta final':''),width),fit(width<65?'PgUp/Dn | ↑↓/←→ | Enter | Esc: no':'PgUp/PgDn: revisar | ↑↓/←→: elegir | Enter: confirmar | Esc: no',width)],offset,maxOffset};
  }
  if(session.palette){
    const matches=paletteMatches(session.palette.query),page=height-6;
    const start=Math.max(0,Math.min(session.palette.index-Math.floor(page/2),Math.max(0,matches.length-page)));
    const body=Array.from({length:page},(_,i)=>{
      const command=matches[start+i];
      return command?fit((start+i===session.palette!.index?'› ':'  ')+command.label,width):'';
    });
    if(!matches.length)body[0]=fit('Sin resultados. Editá la búsqueda.',width);
    return {lines:[paint(header,36),fit('COMANDOS · buscar por nombre o sección',width),fit(options.paletteInput??'> '+session.palette.query,width),sep,...body,
      fit(matches.length+' opciones · ↑↓ elegir · Enter abrir',width),fit('Esc volver · No ejecuta comandos de shell',width)],offset:0,maxOffset:0};
  }
  if(options.conversation&&session.view==='session'){
    const projection=conversationProjection(session);
    const editor=session.active?['Trabajo activo: Ctrl+C solicita cancelación.']:(options.editorLines?.length?options.editorLines:[options.inputLine]);
    const visibleEditor=editor.slice(0,height-6);
    const page=height-5-visibleEditor.length;
    const lines=wrapTextWithAnsi(projection.lines.join('\n'),width);
    const maxOffset=Math.max(0,lines.length-page),offset=Math.max(0,Math.min(maxOffset,options.offset??maxOffset));
    const body=Array.from({length:page},(_,i)=>fit(lines[offset+i]??'',width));
    return {lines:[paint(fit(header+' · Conversación experimental',width),36),fit(projection.task,width),sep,...body,
      fit(projection.status,width),...visibleEditor.map(line=>fit(line,width)),
      fit(width<75?'Ctrl+K comandos | Enter | PgUp/Dn':'Ctrl+K comandos | Enter enviar | Alt+Enter línea | PgUp/Dn | Ctrl+C',width)],offset,maxOffset};
  }
  const content=shellContent(session,width),o=session.observation;
  const page=height-6,maxOffset=Math.max(0,content.lines.length-page),offset=Math.max(0,Math.min(maxOffset,options.offset??(session.settingsCenter||session.wizard?0:maxOffset)));
  const current=Array.from({length:page},(_,i)=>content.lines[offset+i]??'');
  const nav=views.map(v=>(v===session.view?'> ':'  ')+labels[v]);
  const metrics=['INSPECTOR','Fase: '+(o.phase??'-'),'Rol: '+(o.role??'-'),'Modelo: '+(o.model??'-'),'Intentos: '+o.attempts,'Retries: '+o.retries,
    'Tokens reportados: '+(o.reportedTokens??'?'),'Uso desconocido: '+o.unknownUsage,'Sin dato: '+o.missingUsage,'Tools start: '+o.toolsStarted,
    'Tools blocked: '+o.toolsBlocked,'Gates: '+o.gates,...(o.gap?['Eventos incompletos']:[]),...(session.result?['Exit: '+session.result.exitCode]:[])];
  const body=content.wide?current.map((line,i)=>pad(nav[i]??'',content.nav)+' | '+pad(line,content.center)+' | '+pad(metrics[i]??'',content.inspector)):current.map(line=>fit(line,width));
  const navLine=views.map(v=>v===session.view?'['+labels[v]+']':labels[v]).join(' ');
  const status=(session.active?'ACTIVO':'LISTO')+' · '+session.notice+(o.gap?' · eventos incompletos':'');
  return {lines:[paint(header,36),fit(navLine,width),sep,...body,fit(status,width),
    fit(session.active?'Trabajo activo: Ctrl+C solicita cancelación.':session.view==='session'||session.preferencesEditing||session.exportEditing||session.draft&&session.draft.step!=='ready'?options.inputLine:session.view==='history'?'↑↓ selección | Enter detalle | r recuperar':session.view==='metrics'?(session.liveMetrics?'Ctrl+K: comandos | PgUp/PgDn: revisar':session.metricsDetail?'F5 volver a muestra':'↑↓ traza | Enter detalle | F6 ventana | F7 JSON | F8 OTLP | F9 enviar'):session.view==='settings'?(session.wizard?((session.wizard.step==='model'&&session.wizard.manual||session.wizard.step==='auth'&&session.wizard.providerEditing)?options.inputLine:'↑↓ elegir | Enter | Esc volver'):session.settingsCenter?.editor?(session.settingsCenter.editor.choices.length?('←→ '+safeText(session.settingsCenter.editor.choices[session.settingsCenter.editor.index])+' | Enter | Esc'):options.inputLine):session.settingsCenter?'←→ sección | ↑↓ opción | Enter | Esc':'F7 Settings Center | F9 Wizard'):'PgUp/PgDn: revisar plan y evidencia',width),
    fit(width<70?'Ctrl+K comandos | Tab | PgUp/PgDn':'Ctrl+K comandos | Tab vistas | PgUp/PgDn | F5 consulta | Ctrl+C cancelar',width)],offset,maxOffset};
}
