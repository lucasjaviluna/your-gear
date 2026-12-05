import type {ApplicationEvent,ApplicationPorts,ApplicationResult} from '../application-ports.ts';
import type {TelemetryEvent} from '../telemetry/events.ts';
import {GearFailure} from '../reliability/failure.ts';

export const views=['session','plan','history','metrics','settings'] as const;
export type View=typeof views[number];
export type Gate=Readonly<{id:number;kind:'approval'|'review'|'setup';description:string}>;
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
  const seen=new Set<string>();let files=0,tests=0;
  while(i<args.length){
    const flag=args[i++],value=args[i++];
    if(!value||value.startsWith('-')||value.length>4096||/[\x00-\x1f\x7f-\x9f]/.test(value))throw usage();
    if(mode==='direct'){
      if(flag!=='--mcp'&&flag!=='--skill'||seen.has(flag))throw usage();
      seen.add(flag);
    }else{
      if(flag==='--context'){if(++files>8)throw usage();}
      else if(flag==='--verify-test'&&mode!=='plan'){if(++tests>3||!/\.(?:test|spec)\.(?:js|mjs|cjs)$/i.test(value)||/[*?[\]{}]/.test(value))throw usage();}
      else throw usage();
    }
    prefix.push(flag,value);
  }
  if(mode==='task'&&!tests)throw usage();
  return Object.freeze({mode,prefix:Object.freeze(prefix),preview:false});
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
type BufferView={text:string;truncated:boolean};
const empty=():BufferView=>({text:'',truncated:false});
function append(buffer:BufferView,text:string){
  // Bound before projection as well as after projection. Preserve a suffix
  // for streaming; flag losses rather than silently pretending completeness.
  const part=safeText(text.slice(-MAX_TEXT));
  const combined=buffer.text+part;
  buffer.truncated ||= text.length>MAX_TEXT||combined.length>MAX_TEXT;
  buffer.text=combined.slice(-MAX_TEXT);
}
export type ObservationView={runId?:string;seq:number;phase?:string;role?:string;model?:string;attempts:number;retries:number;
  reportedTokens:number|null;unknownUsage:number;missingUsage:number;toolsStarted:number;toolsBlocked:number;gates:number;gap:boolean};
const blankObservation=():ObservationView=>({seq:0,attempts:0,retries:0,reportedTokens:0,unknownUsage:0,missingUsage:0,toolsStarted:0,toolsBlocked:0,gates:0,gap:false});
export function updateObservation(s:ObservationView,e:TelemetryEvent){
  if(s.runId&&s.runId!==e.runId||e.seq<=s.seq){s.gap=true;return;}
  if(e.seq!==s.seq+1)s.gap=true;
  s.runId=e.runId;s.seq=e.seq;
  if(e.kind==='phase-entered')s.phase=e.phase;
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
const localCommands:Partial<Record<View,readonly string[]>>={history:['workflows'],metrics:['telemetry','report','--days','7'],settings:['config','show']};
/** Single owner of one active invocation. Gate answers use an ephemeral ID;
 * events never resolve gates. View navigation is presentation only. */
export class TuiSession{
  view:View='session';
  output=empty();diagnostic=empty();queries:Partial<Record<View,BufferView>>={};
  observation=blankObservation();
  lastPrompt='';notice='Listo. Cada envío inicia una nueva invocación.';
  result?:ApplicationResult;
  gate?:Gate;
  active=false;cancelling=false;closed=false;
  private nextGate=0;
  private controller?:AbortController;
  private settleGate?: (answer:string)=>void;
  private pending?:Promise<ApplicationResult|undefined>;
  readonly launch:Launch;
  private readonly run:Run;
  private readonly changed:()=>void;
  constructor(launch:Launch,run:Run,changed:()=>void=()=>{}){
    this.launch=Object.freeze({...launch,prefix:Object.freeze([...launch.prefix])});
    this.run=run;this.changed=changed;
  }
  private notify(){try{this.changed();}catch{/* presentation only */}}
  selectNext(){
    if(this.gate||this.closed)return;
    this.view=views[(views.indexOf(this.view)+1)%views.length];this.notify();
  }
  setNotice(message:string){this.notice=message;this.notify();}
  private ask(kind:Gate['kind'],description:string,signal:AbortSignal,cancel:()=>void):Promise<string>{
    if(!this.active||this.closed||signal.aborted||signal!==this.controller?.signal)return Promise.resolve('');
    if(this.gate||description.length>MAX_GATE||Buffer.byteLength(description)>MAX_GATE){
      this.notice='No se puede presentar el gate completo; se cancela sin autorizar.';
      cancel();this.cancel();return Promise.resolve('');
    }
    const gate=Object.freeze({id:++this.nextGate,kind,description});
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
  submit(prompt:string){
    if(this.active||this.gate||this.closed||this.view!=='session')return;
    let args:readonly string[];
    try{args=promptArgs(this.launch,prompt);}catch{this.setNotice('Solicitud vacía o demasiado extensa.');return;}
    this.lastPrompt=safeText(prompt);this.output=empty();this.diagnostic=empty();this.observation=blankObservation();this.result=undefined;
    return this.begin(args,'session');
  }
  refresh(){
    if(this.active||this.gate||this.closed)return;
    const args=localCommands[this.view];
    if(!args){this.setNotice('No hay consulta local para esta vista.');return;}
    const view=this.view;this.queries[view]=empty();return this.begin(args,view);
  }
  private begin(args:readonly string[],view:View){
    const controller=new AbortController();this.controller=controller;this.active=true;this.cancelling=false;
    this.notice=view==='session'?'Ejecutando solicitud.':'Consultando '+view+'…';this.notify();
    const observe=(event:ApplicationEvent)=>{
      if(this.controller!==controller||!this.active)return;
      if(event.kind==='text'){
        if(view==='session')append(event.channel==='output'?this.output:this.diagnostic,event.text);
        else append(this.queries[view]!,event.text);
      }else if(event.kind==='observation'&&view==='session')updateObservation(this.observation,event.event);
      // A settled event is informational; actual ownership ends only when the
      // runner promise (including cleanup) settles.
      this.notify();
    };
    const ports:ApplicationPorts={inputTTY:true,outputTTY:true,diagnosticTTY:true,output:()=>{},diagnostic:()=>{},observe,
      approve:async(description,signal,cancel)=>(await this.ask('approval','¿Autorizar '+description+'? [s/N]',signal,cancel)).trim().toLowerCase()==='s'&&!signal.aborted,
      ask:(description,signal,cancel)=>this.ask('review',description,signal,cancel),
      askSetup:(description,signal,cancel)=>this.ask('setup',description,signal,cancel)};
    const promise=Promise.resolve().then(()=>this.run(args,ports,controller)).then(result=>{
      if(view==='session')this.result=result;
      this.notice='Finalizado · exit '+result.exitCode+(result.cleanupUncertain||result.cleanupFailed?' · revisar cleanup':'');
      return result;
    }).catch(()=>{
      this.notice='Falló la invocación o su cierre. Revisá workspace status antes de reintentar.';
      if(view==='session')this.result={exitCode:1,cleanupFailed:true,cleanupUncertain:true};
      return undefined;
    }).finally(()=>{
      if(this.controller===controller){
        this.settleGate?.('');this.gate=undefined;this.active=false;this.cancelling=false;this.controller=undefined;
        this.notify();
      }
    });
    this.pending=promise;return promise;
  }
}
