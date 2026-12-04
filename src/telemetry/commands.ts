import {inspectTraceFile} from './inspect-file.ts';
import {parseDays,pruneTelemetry,readTelemetryHistory,type TelemetryHistory} from './storage.ts';
import {aggregateExport,buildOtlp,sendOtlp} from './export.ts';
import {uuid} from './events.ts';

const usage=()=>new Error('Uso: your-gear telemetry inspect ARCHIVO | list [--days N] | show RUN_ID | report [--days N] | prune --days N | export json|otlp [--days N] [--endpoint URL]');
type Ports={agentDir:string;signal:AbortSignal;interactive:boolean;approve:(description:string)=>Promise<boolean>};
const code=(history:TelemetryHistory)=>history.unreadable||history.pending||history.report?.totals.invalid||history.report?.totals.incomplete?2:0;
function parseOptions(args:readonly string[]){
  let days:number|undefined,endpoint:string|undefined;
  for(let i=0;i<args.length;i+=2){
    const key=args[i],value=args[i+1];
    if(!value||value.startsWith('-'))throw usage();
    if(key==='--days'&&days===undefined)days=parseDays(value);
    else if(key==='--endpoint'&&endpoint===undefined)endpoint=value;
    else throw usage();
  }
  return {days,endpoint};
}
export async function runTelemetryCommand(args:readonly string[],ports:Ports):Promise<{output:unknown;exitCode:number}>{
  if(ports.signal.aborted)throw new Error('La lectura de telemetría fue cancelada.');
  if(args[0]==='inspect'){
    if(args.length!==2||!args[1]||args[1].startsWith('-'))throw usage();
    const output=inspectTraceFile(args[1],ports.signal);
    return {output,exitCode:output.totals.invalid||output.totals.incomplete?2:0};
  }
  if(args[0]==='show'){
    if(args.length!==2||!uuid(args[1]))throw usage();
    const history=readTelemetryHistory(ports.agentDir,{runId:args[1],signal:ports.signal});
    if(!history.files.length)throw new Error('No existe esa ejecución de telemetría.');
    return {output:history,exitCode:code(history)};
  }
  if(args[0]==='list'||args[0]==='report'){
    const {days,endpoint}=parseOptions(args.slice(1));
    if(endpoint!==undefined)throw usage();
    const history=readTelemetryHistory(ports.agentDir,{days,signal:ports.signal});
    if(args[0]==='report')return {output:history,exitCode:code(history)};
    const {report,...metadata}=history;
    return {output:{...metadata,files:metadata.files.map(file=>{
      const trace=report?.traces.find(t=>t.runId===file.runId);
      return {...file,...(file.readable&&trace?{integrity:trace.integrity,mode:trace.mode,requestStatus:trace.requestStatus,exitCode:trace.exitCode}: {})};
    })},exitCode:code(history)};
  }
  if(args[0]==='prune'){
    const {days,endpoint}=parseOptions(args.slice(1));
    if(days===undefined||endpoint!==undefined)throw usage();
    return {output:pruneTelemetry(ports.agentDir,days),exitCode:0};
  }
  if(args[0]==='export'){
    const format=args[1];
    if(format!=='json'&&format!=='otlp')throw usage();
    const {days,endpoint}=parseOptions(args.slice(2));
    if(endpoint!==undefined&&format!=='otlp')throw usage();
    const history=readTelemetryHistory(ports.agentDir,{days,signal:ports.signal});
    if(endpoint!==undefined){
      // Network export is never automatic; a partial/unreadable sample requires local review first.
      if(code(history)!==0)throw new Error('No se envía una muestra con trazas pendientes, incompletas, inválidas o ilegibles. Revisá telemetry report o seleccioná otro intervalo.');
      if(!history.report?.totals.complete)throw new Error('No hay ejecuciones completas para exportar.');
      const output=await sendOtlp(history,endpoint,ports);
      return {output,exitCode:output.status==='sent'?0:1};
    }
    return {output:format==='json'?aggregateExport(history):buildOtlp(history),exitCode:code(history)};
  }
  throw usage();
}
