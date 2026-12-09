import type {ApplicationEvent,ApplicationPorts,ApplicationResult} from '../application-ports.ts';
import type {GateSpec,Presentation} from '../presentation.ts';
import {uuid} from '../telemetry/events.ts';
import type {TelemetryEvent} from '../telemetry/events.ts';
import {GearFailure} from '../reliability/failure.ts';
import {sections,settingsFields,createSettingsEditor,settingsArgs,canInherit,type SettingsCenter} from './settings-center.ts';
import {wizardChoices,wizardSetupArgs,type WizardState} from './wizard.ts';
import {wizardSelected} from './wizard-menu.ts';
import {paletteMatches,type PaletteState} from './palette.ts';
import {SessionMetricsSample} from './session-metrics.ts';
import {ytkInstallBlockReason} from '../components/install.ts';
import {validAuthProvider} from '../configuration/authentication.ts';

export const views=['session','plan','history','metrics','settings'] as const;
export type View=typeof views[number];
export type Gate=Readonly<{id:number;kind:'approval'|'review'|'setup'|'secret';description:string;spec?:GateSpec}>;
export type Run=(args:readonly string[],ports:ApplicationPorts,controller:AbortController)=>Promise<ApplicationResult>;
export const MAX_TEXT=64*1024,MAX_GATE=128*1024,MAX_PROMPT=16000;
export type Launch=Readonly<{mode:'direct'|'auto'|'task'|'plan';prefix:readonly string[];preview:boolean}>;
const usage=()=>new Error('Uso: your-gear tui [--preview | --auto | --plan | --run-task] [--context ARCHIVO] [--verify-test ARCHIVO] (direct: --mcp NOMBRE, --skill ARCHIVO).');
/** Fixed explicit flags, no shell parsing, prompt always a literal argument. */
export function parseLaunch(args:readonly string[]):Launch{
  if(args.length===1&&args[0]==='--preview')return {mode:'direct',prefix:[],preview:true};
  let mode:Launch['mode']='direct',i=0;
  if(args[0]==='--auto'||args[0]==='--plan'||args[0]==='--run-task'){
    mode=args[0]==='--auto'?'auto':args[0]==='--plan'?'plan':'task';i++;
  }
  const prefix:string[]=mode==='direct'?[]:[mode==='task'?'--run-task':'--'+mode];
  if(mode==='task')prefix.push('--record');
  const seen=new Set<string>();let files=0,tests=0,writes=0;
  const memoryFlags:string[]=[],contextFlags:string[]=[],recallFlags:string[]=[];
  while(i<args.length){
    const flag=args[i++];
    if((mode==='task'||mode==='plan')&&['--memory','--bootstrap','--recall','--context-budget','--context-only'].includes(flag)){
      if(seen.has(flag)||flag==='--memory'&&mode!=='task'||flag==='--bootstrap'&&seen.has('--recall')||flag==='--recall'&&seen.has('--bootstrap'))throw usage();
      seen.add(flag);
      if(flag==='--memory'){memoryFlags.push(flag);continue;}
      if(flag==='--context-only'){contextFlags.push(flag);continue;}
      if(flag==='--bootstrap'){recallFlags.push(flag);continue;}
      const value=args[i++];
      if(!value||value.startsWith('-')||/[\x00-\x1f\x7f-\x9f]/.test(value)||value.trim()!==value)throw usage();
      if(flag==='--recall'){if(value.length>500)throw usage();recallFlags.push(flag,value);}
      else{if(!/^[1-9][0-9]{0,4}$/.test(value)||Number(value)<2||Number(value)>30000)throw usage();contextFlags.push(flag,value);}
      continue;
    }
    const value=args[i++];
    if(!value||value.startsWith('-')||value.length>4096||/[\x00-\x1f\x7f-\x9f]/.test(value))throw usage();
    if(mode==='direct'){
      if(flag!=='--mcp'&&flag!=='--skill'||seen.has(flag))throw usage();
      seen.add(flag);
    }else{
      if(flag==='--context'){if(++files>8)throw usage();}
      else if(flag==='--verify-test'&&mode!=='plan'){if(++tests>3||!/\.(?:test|spec)\.(?:js|mjs|cjs)$/i.test(value)||/[*?[\]{}]/.test(value))throw usage();}
      else if(mode==='auto'&&flag==='--write-file'){if(++writes>8)throw usage();}
      else if(mode==='auto'&&(flag==='--openspec-script'||flag==='--change')&&!seen.has(flag))seen.add(flag);
      else throw usage();
    }
    prefix.push(flag,value);
  }
  if(mode==='task'||mode==='plan')prefix.splice(mode==='task'?2:1,0,...memoryFlags,...contextFlags,...recallFlags);
  if(mode==='task'&&!tests)throw usage();
  if(mode==='auto'&&(seen.has('--openspec-script')||seen.has('--change')||writes)&&!(seen.has('--openspec-script')&&seen.has('--change')&&writes&&files&&tests))throw usage();
  return Object.freeze({mode,prefix:Object.freeze(prefix),preview:false});
}
/** User preference is applied only to bare interactive TUI launches. Explicit
 * CLI arguments are never rewritten and task/SDD scopes are never persisted. */
export function preferredLaunch(launch:Launch,args:readonly string[],route:unknown):Launch{
  if(launch.preview||args.length)return launch;
  return route==='auto'||route==='plan'?parseLaunch(['--'+route]):launch;
}
export function preferredWindowIndex(value:unknown):number{
  const index=windows.findIndex(days=>days===null?value==='all':String(days)===value);
  return index<0?0:index;
}
export function promptArgs(launch:Launch,prompt:string){
  if(!prompt.trim()||prompt.length>MAX_PROMPT)throw new Error('Solicitud vacía o demasiado extensa.');
  return [...launch.prefix,'--',prompt];
}
export function safeText(text:string){
  // Make terminal control/bidi characters visible; never allow raw external
  // ANSI/OSC or invisible format controls into the rendering surface.
  return text.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029\p{Cf}]/gu,c=>'\\u{'+c.codePointAt(0)!.toString(16).toUpperCase()+'}');
}
export type BufferView={text:string;truncated:boolean};
export type TranscriptTurn=Readonly<{prompt:string;output:BufferView;executor:BufferView;result:ApplicationResult;failureCode?:string}>;
export const MAX_TRANSCRIPT_TURNS=8;
const empty=():BufferView=>({text:'',truncated:false});
function append(buffer:BufferView,text:string){
  // Bound before projection as well as after projection. Preserve a suffix
  // for streaming; flag losses rather than silently pretending completeness.
  const part=safeText(text.slice(-MAX_TEXT));
  const combined=buffer.text+part;
  buffer.truncated ||= text.length>MAX_TEXT||combined.length>MAX_TEXT;
  buffer.text=combined.slice(-MAX_TEXT);
}
export type ObservationView={elapsedMs:number;phases:string[];timeline:string[];failureCode?:string;workflowId?:string;requestId?:string;parentWorkflowId?:string;runId?:string;seq:number;phase?:string;role?:string;model?:string;attempts:number;retries:number;
  reportedTokens:number|null;unknownUsage:number;missingUsage:number;toolsStarted:number;toolsBlocked:number;gates:number;gap:boolean};
const blankObservation=():ObservationView=>({elapsedMs:0,phases:[],timeline:[],seq:0,attempts:0,retries:0,reportedTokens:0,unknownUsage:0,missingUsage:0,toolsStarted:0,toolsBlocked:0,gates:0,gap:false});
export function updateObservation(s:ObservationView,e:TelemetryEvent){
  if(s.runId&&s.runId!==e.runId||e.seq<=s.seq){s.gap=true;return;}
  if(e.seq!==s.seq+1)s.gap=true;
  s.runId=e.runId;s.seq=e.seq;s.elapsedMs=e.elapsedMs;
  if(e.requestId)s.requestId=e.requestId;
  if(e.workflowId)s.workflowId=e.workflowId;
  if(e.kind==='workflow-linked')s.parentWorkflowId=e.parentWorkflowId;
  if(e.kind==='phase-entered'){s.phase=e.phase;if(!s.phases.includes(e.phase))s.phases.push(e.phase);}
  if(e.kind==='invocation-end')s.failureCode=e.failureCode;
  const row=timelineRow(e);if(row){s.timeline.push(row);if(s.timeline.length>120)s.timeline.shift();}
  if(e.kind==='model-attempt'){
    s.role=e.operation;
    if(e.status==='started'){s.attempts++;s.model=e.model?e.model.provider+'/'+e.model.modelId:undefined;}
    else if(e.usage){
      const total=(s.reportedTokens??0)+e.usage.reportedTokens;
      s.reportedTokens=s.reportedTokens===null||!Number.isSafeInteger(total)?null:total;
      s.unknownUsage+=e.usage.unknownUsage;
    }else s.missingUsage++;
  }
  if(e.kind==='retry-scheduled')s.retries++;
  if(e.kind==='tool-observation'){if(e.outcome==='started')s.toolsStarted++;if(e.outcome==='blocked')s.toolsBlocked++;}
  if(e.kind==='human-gate')s.gates++;
}
function timelineRow(e:TelemetryEvent):string|undefined{
  const prefix='+'+(e.elapsedMs/1000).toFixed(1)+'s ';
  switch(e.kind){
    case 'phase-entered':return prefix+'Fase '+e.phase;
    case 'model-attempt':return prefix+e.operation+' #'+e.attempt+' '+e.status+(e.failureCode?' / '+e.failureCode:'');
    case 'retry-scheduled':return prefix+'Retry '+e.operation+' #'+e.retry;
    case 'model-budget-exhausted':return prefix+'Presupuesto agotado: '+e.operation;
    case 'tool-observation':return prefix+'Tool '+e.tool+' / '+e.outcome;
    case 'connector-phase':return prefix+e.connector+' / '+e.phase;
    case 'connector-operation':return prefix+e.connector+' '+e.operation+' / '+e.outcome;
    case 'human-gate':return prefix+'Gate '+e.gate+' / '+e.outcome;
    case 'test-result':return prefix+'Test '+e.status;
    case 'verification-result':return prefix+'Verificación '+e.status+' ('+e.supported+'/'+e.total+')';
    case 'invocation-end':return prefix+'Cierre '+(e.requestStatus??'sin estado de solicitud')+' / exit '+e.exitCode;
  }
}
type Payload<K extends Presentation['kind']>=Extract<Presentation,{kind:K}>['value'];
export type RecoveryDraft={id:string;step:'context'|'tests'|'remaining'|'ready';context:string[];tests:string[];remaining:string};
export const windows=[7,30,90,null] as const;
const validPath=(value:string)=>!!value.trim()&&!value.startsWith('-')&&value.length<=4096&&!value.includes('\n')&&safeText(value)===value;
const testPath=(value:string)=>validPath(value)&&/\.(?:test|spec)\.(?:js|mjs|cjs)$/i.test(value)&&! /[*?[\]{}]/.test(value);
export function recoveryArgs(draft:RecoveryDraft){
  if(!uuid(draft.id)||!draft.remaining.trim()||draft.remaining.length>MAX_PROMPT||draft.context.length>8||draft.tests.length<1||draft.tests.length>3||
    draft.context.some(p=>!validPath(p))||draft.tests.some(p=>!testPath(p))||new Set(draft.context).size!==draft.context.length||new Set(draft.tests).size!==draft.tests.length)throw new Error('Selección de recuperación inválida.');
  return ['--recover',draft.id,...draft.context.flatMap(p=>['--context',p]),...draft.tests.flatMap(p=>['--verify-test',p]),'--',draft.remaining];
}
/** Route and plan review do not authorize tool execution. Unknown and effectful gates remain reinforced. */
export function gateNeedsSecondConfirmation(gate:Gate){return !(gate.spec?.kind==='route'||gate.spec?.kind==='plan');}
export function choices(gate:Gate){
  if(gate.kind==='secret'||gate.kind==='setup'||!gate.spec&&gate.kind==='review')return undefined;
  if(gate.spec?.choices==='route')return [{label:'Cancelar',value:''},{label:'Aceptar recomendación',value:'s'},{label:'Simple',value:'simple'},{label:'Task',value:'task'},{label:'SDD',value:'sdd'},{label:'Aclarar',value:'clarify'}];
  if(gate.spec?.choices==='clarify')return [{label:'Cancelar',value:''},{label:'Confirmar aclaración',value:'s'}];
  return [{label:'Rechazar',value:''},{label:gate.spec?.kind==='final-review'?'Aceptar resultado':'Autorizar',value:'s'}];
}
export function preferenceArgs(text:string):string[]{
  let value:unknown;try{value=JSON.parse(text);}catch{throw new Error('Usá un array JSON de argumentos.');}
  if(!Array.isArray(value)||!value.every(v=>typeof v==='string'&&v.length<=128&&safeText(v)===v))throw new Error('Preferencia inválida.');
  const args=value as string[];
  if(args[0]==='model'&&args.length===3||args[0]==='provider'&&args.length===2||args[0]==='connector'&&(args.length===3||args.length===4))return ['config',...args];
  throw new Error('Solo se admiten model, provider o connector.');
}
/** Single owner of one active invocation. Gate answers use an ephemeral ID;
 * events never resolve gates. View navigation is presentation only. */
export class TuiSession{
  view:View='session';
  output=empty();executorOutput=empty();diagnostic=empty();queries:Partial<Record<View,BufferView>>={};
  observation=blankObservation();
  palette?:PaletteState;
  liveMetrics=false;
  readonly sessionMetrics=new SessionMetricsSample();
  readonly transcript:TranscriptTurn[]=[];
  transcriptOmitted=0;
  lastPrompt='';notice='Listo. Cada envío inicia una nueva invocación.';
  result?:ApplicationResult;
  assessment?:Payload<'assessment'>;route?:Payload<'route'>;plan?:Payload<'plan'>;planDecision?:Payload<'plan-decision'>;
  execution?:Payload<'execution'>;tests:Payload<'test'>[]=[];verification?:Payload<'verification'>;
  history:Payload<'history'>=[];historyIndex=0;workflow?:Payload<'workflow'>;reconciliation?:Payload<'reconciliation'>;
  metrics?:Payload<'metrics'>;windowIndex=0;metricsTraceIndex=0;metricsDetail=false;doctor?:Payload<'doctor'>;draft?:RecoveryDraft;preferencesEditing=false;exportEditing=false;showDiagnostics=false;
  settingsCenter?:SettingsCenter;settingsError='';wizard?:WizardState;
  componentPhase?:Payload<'component-phase'>;componentInstall?:Payload<'component-install'>;
  componentRegistration?:Payload<'component-registration'>;
  componentMaintenance?:Payload<'component-maintenance'>;
  memoryCapture?:Payload<'memory-capture'>;
  gateChoice=0;gateArmed=false;
  gate?:Gate;
  active=false;cancelling=false;closed=false;
  private nextGate=0;
  private controller?:AbortController;
  private settleGate?: (answer:string)=>void;
  private pending?:Promise<ApplicationResult|undefined>;
  readonly launch:Launch;
  private readonly run:Run;
  private readonly changed:()=>void;
  private readonly keepTranscript:boolean;
  constructor(launch:Launch,run:Run,changed:()=>void=()=>{},metricsWindow?:string,keepTranscript=false){
    this.keepTranscript=keepTranscript;
    this.launch=Object.freeze({...launch,prefix:Object.freeze([...launch.prefix])});
    this.run=run;this.changed=changed;this.windowIndex=preferredWindowIndex(metricsWindow);
  }
  private notify(){try{this.changed();}catch{/* presentation only */}}
  selectNext(delta=1){
    if(this.gate||this.closed||this.palette||this.draft||this.preferencesEditing||this.exportEditing||this.settingsCenter||this.wizard)return;
    this.view=views[(views.indexOf(this.view)+delta+views.length)%views.length];this.notify();
  }
  setNotice(message:string){this.notice=message;this.notify();}
  openPalette(){
    if(this.closed||this.active||this.gate||this.wizard||this.draft||this.preferencesEditing||this.exportEditing||this.settingsCenter?.editor)return false;
    this.palette={query:'',index:0};this.notify();return true;
  }
  closePalette(){if(this.palette){this.palette=undefined;this.notify();}}
  filterPalette(query:string){
    if(!this.palette||query.length>80||query.includes('\n')||safeText(query)!==query)return;
    this.palette.query=query;this.palette.index=0;this.notify();
  }
  movePalette(delta:number){
    if(!this.palette)return;
    const count=paletteMatches(this.palette.query).length;
    this.palette.index=Math.max(0,Math.min(count-1,this.palette.index+delta));this.notify();
  }
  choosePalette(){
    const palette=this.palette;
    if(!palette||this.active||this.gate||this.closed||this.wizard||this.draft||this.preferencesEditing||this.exportEditing||this.settingsCenter?.editor)return;
    const command=paletteMatches(palette.query)[palette.index];if(!command)return;
    this.palette=undefined;this.settingsCenter=undefined;
    switch(command.id){
      case 'chat':case 'diagnostics':this.view='session';this.showDiagnostics=command.id==='diagnostics';break;
      case 'plan':this.view='plan';break;
      case 'history':case 'recover':this.view='history';this.notify();return this.refresh();
      case 'live':this.view='metrics';this.liveMetrics=true;break;
      case 'metrics':this.view='metrics';this.liveMetrics=false;this.notify();return this.refresh();
      case 'doctor':this.view='settings';this.notify();return this.refresh();
      case 'settings':this.view='settings';return this.openSettingsCenter(command.section);
      case 'wizard':return this.openWizard();
    }
    this.notify();
  }
  private ask(kind:Gate['kind'],description:string,signal:AbortSignal,cancel:()=>void,spec?:GateSpec):Promise<string>{
    if(!this.active||this.closed||signal.aborted||signal!==this.controller?.signal)return Promise.resolve('');
    if(this.gate||description.length>MAX_GATE||Buffer.byteLength(description)>MAX_GATE){
      this.notice='No se puede presentar el gate completo; se cancela sin autorizar.';
      cancel();this.cancel();return Promise.resolve('');
    }
    const gate=Object.freeze({id:++this.nextGate,kind,description,...(spec?{spec:Object.freeze({...spec})}:{})});
    this.gateChoice=0;this.gateArmed=false;
    this.gate=gate;
    return new Promise<string>(resolve=>{
      const done=(answer:string)=>{
        if(this.gate?.id!==gate.id)return;
        signal.removeEventListener('abort',abort);
        this.gate=undefined;this.settleGate=undefined;
        resolve(signal.aborted||this.closed?'':answer);this.notify();
      };
      const abort=()=>done('');
      this.settleGate=done;
      signal.addEventListener('abort',abort,{once:true});
      if(signal.aborted)abort();
      this.notify();
    });
  }
  answer(id:number,answer:string){
    if(this.closed||this.cancelling||this.gate?.id!==id||answer.length>MAX_PROMPT||this.controller?.signal.aborted)return false;
    this.settleGate?.(answer);return true;
  }
  changeChoice(delta:number){
    if(!this.gate||this.closed)return;
    const options=choices(this.gate);if(!options)return;
    this.gateChoice=(this.gateChoice+delta+options.length)%options.length;this.gateArmed=false;this.notify();
  }
  confirmChoice(id:number,reviewed:boolean,armedRendered:boolean){
    if(this.gate?.id!==id)return false;
    const option=choices(this.gate)?.[this.gateChoice];if(!option)return false;
    if(!option.value)return this.answer(id,'');
    if(!reviewed){this.gateArmed=false;this.setNotice('Revisá hasta el final del preview antes de confirmar.');return false;}
    if(!gateNeedsSecondConfirmation(this.gate))return this.answer(id,option.value);
    if(!this.gateArmed){this.gateArmed=true;this.notify();return false;}
    if(!armedRendered)return false;
    return this.answer(id,option.value);
  }
  cancel(){
    if(!this.active||this.cancelling)return;
    this.cancelling=true;this.notice='Cancelando; esperando cierre real. Los efectos anteriores pueden permanecer.';
    this.controller?.abort(new GearFailure('cancelled','La ejecución fue cancelada.'));
    this.settleGate?.('');this.notify();
  }
  async close(){
    this.closed=true;this.cancel();this.settleGate?.('');
    await this.pending;
  }
  private resetRun(prompt:string){
    // Local, bounded presentation history only; never fed back into an agent.
    if(this.keepTranscript&&this.lastPrompt&&this.result){
      this.transcript.push({prompt:this.lastPrompt,output:{...this.output},executor:{...this.executorOutput},result:{...this.result},failureCode:this.observation.failureCode});
      if(this.transcript.length>MAX_TRANSCRIPT_TURNS){this.transcript.shift();this.transcriptOmitted++;}
    }
    this.view='session';this.lastPrompt=safeText(prompt);this.output=empty();this.executorOutput=empty();this.diagnostic=empty();this.observation=blankObservation();this.result=undefined;
    this.showDiagnostics=false;this.assessment=undefined;this.route=undefined;this.plan=undefined;this.planDecision=undefined;this.execution=undefined;this.tests=[];this.verification=undefined;
  }
  submit(prompt:string){
    if(this.active||this.gate||this.closed||this.palette||this.view!=='session')return;
    let args:readonly string[];
    try{args=promptArgs(this.launch,prompt);}catch{this.setNotice('Solicitud vacía o demasiado extensa.');return;}
    this.resetRun(prompt);
    return this.begin(args,'session');
  }
  refresh(){
    if(this.active||this.gate||this.closed||this.palette)return;
    if(this.draft||this.preferencesEditing||this.exportEditing||this.settingsCenter?.editor)return;
    if(this.view==='history'){this.history=[];this.historyIndex=0;this.workflow=undefined;this.reconciliation=undefined;return this.query(['workflows'],'history');}
    if(this.view==='metrics'&&this.liveMetrics){this.notify();return;}
    if(this.view==='metrics'){this.metrics=undefined;this.metricsDetail=false;this.metricsTraceIndex=0;return this.query(['telemetry','report',...this.windowArgs()],'metrics');}
    if(this.view==='settings'){this.settingsError='';this.doctor=undefined;return this.query(['doctor','--json'],'settings');}
    this.setNotice('No hay consulta local para esta vista.');
  }
  private query(args:readonly string[],view:View){this.queries[view]=empty();return this.begin(args,view);}
  private windowArgs(){const days=windows[this.windowIndex];return days===null?[]:['--days',String(days)];}
  cycleWindow(){if(this.closed||this.active||this.gate||this.view!=='metrics'||this.metricsDetail||this.exportEditing)return;this.windowIndex=(this.windowIndex+1)%windows.length;return this.refresh();}
  moveMetricsTrace(delta:number){
    if(this.closed||this.active||this.gate||this.view!=='metrics'||this.metricsDetail||this.exportEditing)return;
    const rows=this.metrics?.report?.traces??[];
    if(!rows.length)return;
    this.metricsTraceIndex=Math.max(0,Math.min(rows.length-1,this.metricsTraceIndex+delta));this.notify();
  }
  inspectMetricsTrace(){
    if(this.closed||this.active||this.gate||this.view!=='metrics'||this.metricsDetail||this.exportEditing)return;
    const row=this.metrics?.report?.traces[this.metricsTraceIndex];
    if(!row||!uuid(row.runId))return;
    this.metricsDetail=true;this.metrics=undefined;
    return this.query(['telemetry','show',row.runId],'metrics');
  }
  exportMetrics(format:'json'|'otlp'){
    if(this.closed||this.active||this.gate||this.view!=='metrics'||this.metricsDetail||this.exportEditing)return;
    this.metrics=undefined;return this.query(['telemetry','export',format,...this.windowArgs()],'metrics');
  }
  editEndpoint(){if(!this.closed&&!this.active&&!this.gate&&this.view==='metrics'&&!this.metricsDetail){this.exportEditing=true;this.notify();}}
  sendMetrics(endpoint:string){
    if(this.closed||this.active||this.gate||this.view!=='metrics'||this.metricsDetail||!this.exportEditing)return;
    if(!endpoint.trim()||endpoint.length>512||safeText(endpoint)!==endpoint){this.setNotice('Destino OTLP inválido.');return;}
    this.exportEditing=false;this.metrics=undefined;return this.query(['telemetry','export','otlp',...this.windowArgs(),'--endpoint',endpoint],'metrics');
  }
  toggleDiagnostics(){if(this.view==='session'&&!this.gate){this.showDiagnostics=!this.showDiagnostics;this.notify();}}
  catalog(){if(this.closed||this.active||this.gate||this.view!=='settings'||this.preferencesEditing||this.settingsCenter?.editor)return;const flag=this.doctor?.settings?.authMode==='api-key'?'--api-catalog':'--models';this.doctor=undefined;return this.query(['doctor','--json',flag],'settings');}
  openWizard(){
    if(this.closed||this.active||this.gate||this.wizard||this.settingsCenter||this.draft||this.preferencesEditing||this.exportEditing)return;
    this.view='settings';this.wizard={step:'welcome',index:0,manual:false};this.doctor=undefined;this.notify();
    return this.query(['doctor','--json'],'settings');
  }
  wizardDiagnostic(models=false){
    const w=this.wizard;if(!w||this.active||this.gate||this.closed||(w.step==='review'||w.providerEditing))return;
    const flag=this.doctor?.settings?.authMode==='api-key'?'--api-catalog':'--models';
    w.index=0;w.error=undefined;this.doctor=undefined;
    return this.query(models?['doctor','--json',flag]:['doctor','--json'],'settings');
  }
  moveWizardChoice(delta:number){
    const w=this.wizard;if(!w||w.step!=='model'||w.manual||this.active||this.gate||this.closed)return;
    const count=wizardChoices(this.doctor).length;w.index=(w.index+delta+count)%count;w.error=undefined;this.notify();
  }
  toggleWizardProvider(){
    const w=this.wizard;if(!w||w.step!=='auth'||this.active||this.gate||this.closed)return;
    w.providerEditing=!w.providerEditing;w.error=undefined;this.notify();
  }
  moveWizardAuth(){
    const w=this.wizard;if(!w||w.step!=='auth'||w.providerEditing||this.active||this.gate||this.closed)return;
    w.authChoice=(w.authChoice??(this.doctor?.settings?.authMode==='api-key'?'api-key':'pi-subscription'))==='api-key'?'pi-subscription':'api-key';w.error=undefined;this.notify();
  }
  async applyWizardAuth(){
    const w=this.wizard;if(!w||w.step!=='auth'||w.providerEditing||!w.authChoice||this.active||this.gate||this.closed)return;
    const result=await this.query(['config','auth',w.authChoice],'settings');
    if(this.closed||this.wizard!==w)return result;
    if(result?.exitCode!==0){w.authChoice=undefined;w.error='Cambio de autenticación no aplicado o fallido. Elegí otra opción o reintentá.';this.notify();return result;}
    await this.wizardDiagnostic();w.authChoice=undefined;this.notify();return result;
  }
  manualWizardModel(){
    const w=this.wizard;if(!w||w.step!=='model'||this.active||this.gate||this.closed||this.doctor?.onboarding!=='new')return;
    w.manual=!w.manual;w.error=undefined;this.notify();
  }
  moveWizardMenu(delta:number){
    const w=this.wizard;if(!w||this.active||this.gate||this.closed||(w.step==='model'&&w.manual)||(w.step==='auth'&&w.providerEditing))return;
    const {items,index}=wizardSelected(w,this.doctor);
    w.menuIndex=(index+delta+items.length)%items.length;w.error=undefined;this.notify();
  }
  wizardBack(){
    const w=this.wizard;if(!w||this.active||this.gate||this.closed)return;
    if(w.step==='auth'&&w.providerEditing){w.providerEditing=false;}
    else if(w.step==='model'&&w.manual){w.manual=false;}
    else if(w.step==='welcome'){this.cancelDraft();return;}
    else if(w.step==='auth'){w.step='welcome';}
    else if(w.step==='model'||w.step==='finish'){w.step='auth';}
    else if(w.step==='review'){w.step='model';}
    w.authChoice=undefined;w.menuIndex=0;w.error=undefined;this.notify();
  }
  async chooseWizardAction(value=''){
    const w=this.wizard;if(!w||this.active||this.gate||this.closed)return;
    const {items,index}=wizardSelected(w,this.doctor);
    const selected=items[index];const step=w.step;
    if(w.step==='model'&&w.manual||w.step==='auth'&&w.providerEditing){await this.advanceWizard(value);}
    else switch(selected.id){
      case 'next':w.authChoice=undefined;await this.advanceWizard(value);break;
      case 'back':this.wizardBack();break;
      case 'skip':this.cancelDraft();break;
      case 'diagnose':await this.wizardDiagnostic();break;
      case 'catalog':await this.wizardDiagnostic(true);break;
      case 'pi':case 'api':
        w.authChoice=selected.id==='pi'?'pi-subscription':'api-key';
        await this.applyWizardAuth();break;
      case 'provider':this.toggleWizardProvider();break;
      case 'credential':await this.wizardCredential();break;
      case 'manual':this.manualWizardModel();break;
      case 'model':w.index=selected.modelIndex??0;await this.advanceWizard();break;
      case 'install':await this.wizardInstallYtk();break;
      case 'register':await this.wizardRegisterYtk();break;
      case 'probe':await this.wizardProbeYtk();break;
      case 'memory-on':case 'memory-off':await this.wizardMemoryPolicy(selected.id==='memory-on'?'on':'off');break;
      case 'settings':await this.wizardSettings();break;
    }
    if(this.wizard===w){if(w.step!==step||w.manual||w.providerEditing)w.menuIndex=0;this.notify();}
  }
  async wizardProbeYtk(){
    const w=this.wizard;if(!w||w.step!=='finish'||this.active||this.gate||this.closed)return;
    w.error=undefined;this.componentRegistration=undefined;
    const result=await this.query(['component','probe','ytk-memory'],'settings');
    if(this.closed||this.wizard!==w)return result;
    const observed=this.componentRegistration as Payload<'component-registration'>|undefined;
    if(result?.exitCode===0&&observed?.status==='available')this.setNotice('MCP disponible en esta comprobación. No concede permisos.');
    else{w.error=observed?.status==='blocked'?observed.reason:'Probe no confirmado. Revisá configuración y cleanup antes de repetir.';this.notify();}
    return result;
  }
  async wizardMemoryPolicy(flag:'on'|'off'){
    const w=this.wizard;if(!w||w.step!=='finish'||this.active||this.gate||this.closed)return;
    w.error=undefined;
    const result=await this.query(['config','connector','memory',flag,'--workspace'],'settings');
    if(this.closed||this.wizard!==w)return result;
    if(result?.exitCode!==0){w.error='Cambio de política no confirmado. Actualizá diagnóstico antes de repetir.';this.notify();return result;}
    await this.wizardDiagnostic();
    if(this.closed||this.wizard!==w)return result;
    const policy=this.doctor?.connectorPolicy?.find(p=>p.kind==='memory'&&Boolean(p.workspace)&&!p.offer);
    if(policy?.enabled===(flag==='on'))this.setNotice('Política del proyecto actualizada; no se modifica registro ni base. Aplica a la próxima solicitud.');
    else{w.error='Cambio solicitado, estado efectivo no confirmado. Revisá diagnóstico y política global.';this.notify();}
    return result;
  }
  async advanceWizard(value=''){
    const w=this.wizard;if(!w||this.active||this.gate||this.closed)return;
    w.error=undefined;
    if(w.step==='welcome'){w.step='auth';this.notify();return;}
    if(w.step==='auth'){
      if(w.providerEditing){
        if(!validAuthProvider(value)){w.error='Identificador de proveedor API inválido.';this.notify();return;}
        const result=await this.query(['config','auth','api-key',value],'settings');
        if(this.closed||this.wizard!==w)return result;
        if(result?.exitCode!==0){w.error='No se aprobó el vínculo API o falló el cambio.';this.notify();return result;}
        w.providerEditing=false;w.authChoice=undefined;await this.wizardDiagnostic();this.notify();return result;
      }
      if(w.authChoice){w.error='F8 revisa el cambio de modo; Esc omite el asistente. No se guarda con Enter.';this.notify();return;}
      if(this.doctor?.onboarding==='configured'){w.step='finish';this.notify();return;}
      if(this.doctor?.onboarding!=='new'){w.error='Configuración no verificable. F5 para diagnóstico; Esc para salir sin modificar.';this.notify();return;}
      if(!this.doctor.settings||this.doctor.settings.authMode==='invalid'){w.error='Revisá autenticación/configuración con Doctor; no se modificará automáticamente.';this.notify();return;}
      w.step='model';this.notify();return;
    }
    if(w.step==='model'){
      if(this.observedOnboarding()!=='new'){w.step='auth';w.error='Cambió el estado de configuración; revisá antes de continuar.';this.notify();return;}
      const model=w.manual?value.trim():wizardChoices(this.doctor)[w.index]?.value;
      try{if(w.manual&&!model)throw new Error('Ingresá un identificador o F9 para volver al selector.');wizardSetupArgs(model);}
      catch(error){w.error=error instanceof Error?error.message:'Modelo inválido.';this.notify();return;}
      w.model=model;w.manual=false;w.step='review';this.notify();return;
    }
    if(w.step==='review'){
      // The domain re-reads the user file and never overwrites existing setup.
      const result=await this.query(wizardSetupArgs(w.model),'settings');
      if(this.closed||this.wizard!==w||this.active)return result;
      if(result?.exitCode!==0){w.error='Setup rechazado o fallido. No se confirma configuración. Enter reintenta; Esc sale.';this.notify();return result;}
      this.doctor=undefined;
      await this.query(['doctor','--json'],'settings');
      if(this.closed||this.wizard!==w)return result;
      if(this.observedOnboarding()==='configured'){w.step='finish';w.error=undefined;}
      else{w.error='No se pudo comprobar configuración guardada. Esc para salir y revisar Doctor.';}
      this.notify();return result;
    }
    this.wizard=undefined;this.view='session';this.setNotice('Onboarding cerrado. Enviá una tarea cuando estés listo.');
  }
  private observedOnboarding(){return this.doctor?.onboarding;}
  async wizardCredential(){
    const w=this.wizard;if(!w||w.step!=='auth'||w.providerEditing||this.active||this.gate||this.closed||w.authChoice)return;
    if(!this.doctor?.settings?.authentication?.boundProvider){w.error='Elegí y aprobá primero un proveedor API.';this.notify();return;}
    const result=await this.query(['config','credential','set'],'settings');
    if(this.closed||this.wizard!==w)return result;
    if(result?.exitCode===0){await this.wizardDiagnostic();this.setNotice('Guardado informado por almacén seguro; no verificado con proveedor.');}
    else{w.error='No se confirmó el guardado. Revisá gestor de credenciales o entorno.';this.notify();}
    return result;
  }
  async wizardInstallYtk(){
    const w=this.wizard;if(!w||w.step!=='finish'||this.active||this.gate||this.closed)return;
    w.error=undefined;this.componentInstall=undefined;this.componentPhase=undefined;
    const blocked=ytkInstallBlockReason();
    if(blocked){w.error=blocked+' Enter: continuar sin instalar. F7: configuración.';this.notify();return;}
    const result=await this.query(['component','install','ytk-memory'],'settings');
    if(this.closed||this.wizard!==w)return result;
    const observed=this.componentInstall as Payload<'component-install'>|undefined;
    if(observed?.status==='blocked')w.error=observed.reason+' Enter: continuar sin instalar. F7: configuración.';
    else if(result?.exitCode!==0)w.error='Instalación no confirmada. F5: diagnóstico; F7: configuración; Enter: continuar sin instalar. Revisá el estado antes de reintentar.';
    else{await this.wizardDiagnostic();this.setNotice('Binario instalado; registro y activación separados.');}
    this.notify();return result;
  }
  async wizardRegisterYtk(){
    const w=this.wizard;if(!w||w.step!=='finish'||this.active||this.gate||this.closed)return;
    w.error=undefined;this.componentRegistration=undefined;
    const result=await this.query(['component','register','ytk-memory'],'settings');
    if(this.closed||this.wizard!==w)return result;
    const observed=this.componentRegistration as Payload<'component-registration'>|undefined;
    if(observed?.status==='blocked')w.error=observed.reason+' Enter: continuar sin configurar. F7: configuración.';
    else if(result?.exitCode!==0)w.error='Registro no confirmado. F5: diagnóstico; F7: configuración; Enter: continuar sin configurar.';
    else{await this.wizardDiagnostic();this.setNotice('Registro guardado; probe MCP separado en Settings.');}
    this.notify();return result;
  }
  async wizardSettings(){
    if(!this.wizard||this.wizard.step!=='finish'||this.active||this.gate||this.closed)return;
    this.wizard=undefined;return this.openSettingsCenter();
  }
  openSettingsCenter(section=0){
    if(this.closed||this.active||this.gate||this.view!=='settings'||this.preferencesEditing||this.wizard)return;
    this.settingsCenter={section:Math.max(0,Math.min(sections.length-1,section)),field:0};this.settingsError='';this.notify();
    return this.refresh();
  }
  moveSettingsSection(delta:number){
    const s=this.settingsCenter;if(!s||s.editor||this.active||this.gate||this.closed)return;
    s.section=(s.section+delta+sections.length)%sections.length;s.field=0;this.settingsError='';this.notify();
  }
  moveSettingsField(delta:number){
    const s=this.settingsCenter;if(!s||s.editor||this.active||this.gate||this.closed)return;
    const count=settingsFields(s.section,this.doctor).length;
    s.field=Math.max(0,Math.min(Math.max(0,count-1),s.field+delta));this.settingsError='';this.notify();
  }
  startSettingsEdit(){
    const s=this.settingsCenter;if(!s||s.editor||this.active||this.gate||this.closed)return;
    const field=settingsFields(s.section,this.doctor)[s.field];if(!field)return;
    const editor=createSettingsEditor(field,this.doctor);
    if(!editor){this.setNotice('Opción informativa: configuración externa o incremento pendiente.');return;}
    s.editor=editor;this.settingsError='';this.notify();
  }
  moveSettingsChoice(delta:number){
    const e=this.settingsCenter?.editor;if(!e||!e.choices.length||this.active||this.gate||this.closed)return;
    e.index=(e.index+delta+e.choices.length)%e.choices.length;this.settingsError='';this.notify();
  }
  customSettingsModel(){
    const e=this.settingsCenter?.editor;if(!e||e.field.editor!=='model'||!e.choices.length||this.active||this.gate||this.closed)return;
    e.choices=[];e.index=0;this.notify();
  }
  async saveSettingsValue(value:string,inherit=false){
    const s=this.settingsCenter,e=s?.editor;if(!s||!e||this.active||this.gate||this.closed)return;
    if((e.field.editor==='component'||e.field.editor==='portable')&&!inherit&&e.choices[e.index]==='omit'){s.editor=undefined;this.setNotice(e.field.editor==='portable'?'Portabilidad omitida; configuración conservada.':'Instalación omitida; configuración conservada.');return;}
    let args:string[];
    try{if(inherit&&!canInherit(e.field))throw new Error('Esta opción no admite herencia.');args=settingsArgs(e.field,inherit?'--inherit':e.choices.length?e.choices[e.index]:value);}
    catch(error){this.settingsError=error instanceof Error?error.message:'Valor inválido.';this.notify();return;}
    s.editor=undefined;this.settingsError='';this.doctor=undefined;this.componentInstall=undefined;this.componentPhase=undefined;this.componentRegistration=undefined;this.componentMaintenance=undefined;this.memoryCapture=undefined;this.notify();
    const result=await this.query(args,'settings');
    if(this.closed||this.settingsCenter!==s||this.active)return result;
    if(e.field.editor==='portable'){
      if(result?.exitCode===0)this.setNotice('Portabilidad procesada. Revisá resultado local; F5 actualiza diagnóstico.');
      else{this.settingsError='Portabilidad no aplicada o cancelada. Revisá resultado.';this.notify();}
    }
    else if(e.field.id==='component.capture'){
      const observed=this.memoryCapture as Payload<'memory-capture'>|undefined;
      if(observed?.status==='stored'&&result?.exitCode===0)this.setNotice('Nota técnica guardada y confirmada por lectura.');
      else{this.settingsError='Nota no confirmada. Revisá estado antes de repetir; no se hará replay.';this.notify();}
    }
    else if(e.field.id==='component.maintenance'){
      const observed=this.componentMaintenance as Payload<'component-maintenance'>|undefined;
      if(result?.exitCode===0&&observed){
        const detail=observed.reason??[observed.status,observed.version,observed.destination,observed.files?JSON.stringify(observed.files):undefined,observed.backup?'backup '+observed.backup:undefined,observed.receipt?'intención '+observed.receipt:undefined].filter(Boolean).join(' · ');
        this.setNotice(detail);
      }else{this.settingsError=observed?.reason??'Mantenimiento no confirmado; revisá estado antes de repetir.';this.notify();}
    }
    else if(e.field.id==='component.registration'){
      const observed=this.componentRegistration as Payload<'component-registration'>|undefined;
      await this.refresh();
      if(this.closed||this.settingsCenter!==s)return result;
      if(observed?.status==='registered'&&result?.exitCode===0)this.setNotice('Registro guardado; probe MCP separado.');
      else if(observed?.status==='available'&&result?.exitCode===0)this.setNotice('Probe MCP disponible en esta comprobación; no concede permisos.');
      else{this.settingsError=observed?.status==='blocked'?observed.reason:'Operación no confirmada; revisá base, registro y cleanup antes de reintentar.';this.notify();}
    }
    else if(e.field.editor==='component'){
      const observed=this.componentInstall as Payload<'component-install'>|undefined;
      if(result?.exitCode===0){await this.refresh();this.setNotice('Binario instalado; registro y activación separados.');}
      else{await this.refresh();this.settingsError=observed?.status==='blocked'?observed.reason:'Instalación no aplicada; Enter reintenta o Esc omite.';this.notify();}
    }
    else if(result?.exitCode===0&&e.field.editor==='credential'){await this.refresh();if(!this.closed&&this.settingsCenter===s)this.setNotice(args[2]==='check'?'Credencial presente; no se verificó con el proveedor.':args[2]==='set'?'Guardado informado por almacén seguro; no verificado con proveedor.':'Retiro solicitado; verificá el gestor del sistema.');}
    else if(result?.exitCode===0){const refreshed=await this.refresh();if(!this.closed&&this.settingsCenter===s)this.setNotice(refreshed?.exitCode===0?'Preferencia procesada; revisá el origen efectivo.':'Preferencia procesada; diagnóstico con avisos/errores o no disponible.');}
    else{this.settingsError='Cambio no aplicado o invocación fallida. F5 vuelve a consultar.';this.notify();}
    return result;
  }
  editPreferences(){if(!this.closed&&!this.active&&!this.gate&&this.view==='settings'&&!this.settingsCenter){this.preferencesEditing=true;this.notify();}}
  savePreferences(text:string){
    if(this.closed||this.active||!this.preferencesEditing)return;
    let args:string[];try{args=preferenceArgs(text);}catch{this.setNotice('Preferencia inválida. Usá un array JSON de model/provider/connector.');return;}
    this.preferencesEditing=false;this.doctor=undefined;return this.query(args,'settings');
  }
  moveHistory(delta:number){if(this.closed||this.active||this.gate||this.draft||this.view!=='history'||!this.history.length)return;
    this.historyIndex=Math.max(0,Math.min(this.history.length-1,this.historyIndex+delta));this.workflow=undefined;this.reconciliation=undefined;this.notify();}
  inspectSelected(){
    if(this.closed||this.active||this.gate||this.draft||this.view!=='history')return;
    const row=this.history[this.historyIndex];if(!row||!uuid(row.id))return;
    this.workflow=undefined;return this.query(['workflow',row.id],'history');
  }
  startRecovery(){
    if(this.closed||this.active||this.gate||this.draft||this.view!=='history')return;
    const row=this.history[this.historyIndex];
    if(!row||!uuid(row.id)||row.stage==='unreadable'||row.stage==='accepted'||('requestRoute' in row&&row.requestRoute==='sdd')||row.complete&&(!('effectsMayHaveOccurred' in row)||!row.effectsMayHaveOccurred)){
      this.setNotice('Workflow no elegible para recuperación guiada; revisá su estado.');return;
    }
    this.reconciliation=undefined;this.draft={id:row.id,step:'context',context:[],tests:[],remaining:''};this.notify();
  }
  cancelDraft(){if(this.active||this.gate)return;if(this.wizard){this.wizard=undefined;this.view='session';this.setNotice('Onboarding omitido. Config F9 permite reabrir.');return;}if(this.settingsCenter){if(this.settingsCenter.editor)this.settingsCenter.editor=undefined;else this.settingsCenter=undefined;this.settingsError='';this.notify();return;}this.draft=undefined;this.preferencesEditing=false;this.exportEditing=false;this.notify();}
  advanceRecovery(value:string){
    const d=this.draft;if(this.closed||!d||this.active||this.gate||d.step==='ready')return;
    if(d.step==='context'||d.step==='tests'){
      const context=d.step==='context',list=context?d.context:d.tests;
      if(!value.trim()){
        if(!context&&!list.length){this.setNotice('Seleccioná al menos una prueba Node existente.');return;}
        d.step=context?'tests':'remaining';this.notify();return;
      }
      if(!(context?validPath(value):testPath(value))||list.includes(value)||list.length>=(context?8:3)){this.setNotice('Ruta inválida, duplicada o límite alcanzado.');return;}
      list.push(value);this.notify();return;
    }
    d.remaining=value;
    try{recoveryArgs(d);}catch{this.setNotice('Trabajo pendiente o selección inválida.');return;}
    const row=this.history[this.historyIndex];
    if(row&&'effectsMayHaveOccurred' in row&&row.effectsMayHaveOccurred&&!d.context.length){d.step='context';this.setNotice('Posibles efectos: seleccioná contexto actual.');return;}
    d.step='ready';
    return this.query(['workflow','reconcile',d.id,...d.context.flatMap(p=>['--context',p])],'history');
  }
  recoverSelected(){
    const d=this.draft;if(this.closed||this.active||this.gate||!d||d.step!=='ready'||this.reconciliation?.workflowId!==d.id)return;
    let args:string[];try{args=recoveryArgs(d);}catch{this.setNotice('Selección inválida.');return;}
    this.draft=undefined;this.resetRun('Recuperación '+d.id+': '+d.remaining);return this.begin(args,'session');
  }
  private present(data:Presentation,view:View){
    switch(data.kind){
      case 'assessment':if(view==='session')this.assessment=data.value;break;
      case 'route':if(view==='session')this.route=data.value;break;
      case 'plan':if(view==='session')this.plan=data.value;break;
      case 'plan-decision':if(view==='session')this.planDecision=data.value;break;
      case 'execution':if(view==='session')this.execution=data.value;break;
      case 'test':if(view==='session'&&this.tests.length<3)this.tests.push(data.value);break;
      case 'verification':if(view==='session')this.verification=data.value;break;
      case 'history':if(view==='history'){this.history=data.value.slice(0,50);this.historyIndex=0;}break;
      case 'workflow':if(view==='history')this.workflow=data.value;break;
      case 'reconciliation':if(view==='history'&&this.draft?.id===data.value.workflowId)this.reconciliation=data.value;break;
      case 'metrics':if(view==='metrics')this.metrics=data.value;break;
      case 'component-phase':if(view==='settings')this.componentPhase=data.value;break;
      case 'memory-capture':if(view==='settings')this.memoryCapture=data.value;break;
      case 'component-maintenance':if(view==='settings')this.componentMaintenance=data.value;break;
      case 'component-registration':if(view==='settings')this.componentRegistration=data.value;break;
      case 'component-install':if(view==='settings')this.componentInstall=data.value;break;
      case 'doctor':if(view==='settings'){this.doctor=data.value;const s=this.settingsCenter;if(s)s.field=Math.min(s.field,Math.max(0,settingsFields(s.section,this.doctor).length-1));}break;
    }
  }
  private begin(args:readonly string[],view:View){
    const controller=new AbortController();this.controller=controller;this.active=true;this.cancelling=false;
    if(view==='session')this.sessionMetrics.start();
    this.notice=view==='session'?'Ejecutando solicitud.':'Consultando '+view+'…';this.notify();
    const observe=(event:ApplicationEvent)=>{
      if(this.controller!==controller||!this.active)return;
      if(event.kind==='text'){
        if(view==='session')append(event.channel==='output'?this.output:this.diagnostic,event.text);
        else append(this.queries[view]!,event.text);
      }else if(event.kind==='observation'&&view==='session'){updateObservation(this.observation,event.event);this.sessionMetrics.observe(event.event);}
      else if(event.kind==='agent-text'&&view==='session')append(this.executorOutput,event.text);
      else if(event.kind==='presentation')this.present(event.data,view);
      // A settled event is informational; actual ownership ends only when the
      // runner promise (including cleanup) settles.
      this.notify();
    };
    const ports:ApplicationPorts={inputTTY:true,outputTTY:true,diagnosticTTY:true,output:()=>{},diagnostic:()=>{},observe,
      approve:async(description,signal,cancel,spec)=>(await this.ask('approval','¿Autorizar '+description+'? [s/N]',signal,cancel,spec)).trim().toLowerCase()==='s'&&!signal.aborted,
      ask:(description,signal,cancel,spec)=>this.ask('review',description,signal,cancel,spec),
      askSetup:(description,signal,cancel)=>this.ask('setup',description,signal,cancel),
      askSecret:(description,signal,cancel)=>this.ask('secret',description,signal,cancel)};
    const promise=Promise.resolve().then(()=>this.run(args,ports,controller)).then(result=>{
      if(view==='session')this.result=result;
      if(view==='history'&&this.draft?.step==='ready'&&result.exitCode!==0)this.reconciliation=undefined;
      this.notice='Finalizado · exit '+result.exitCode+(result.cleanupUncertain||result.cleanupFailed?' · revisar cleanup':'');
      return result;
    }).catch(()=>{
      this.notice='Falló la invocación o su cierre. Revisá workspace status antes de reintentar.';
      if(view==='session')this.result={exitCode:1,cleanupFailed:true,cleanupUncertain:true};
      if(view==='history'&&this.draft?.step==='ready')this.reconciliation=undefined;
      return undefined;
    }).finally(()=>{
      if(this.controller===controller){
        if(view==='session')this.sessionMetrics.finish();
        this.settleGate?.('');this.gate=undefined;this.active=false;this.cancelling=false;this.controller=undefined;
        this.notify();
      }
    });
    this.pending=promise;return promise;
  }
}
