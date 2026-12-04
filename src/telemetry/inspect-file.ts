import {openSync,lstatSync,fstatSync,readSync,closeSync,constants} from 'node:fs';
import {inspectTelemetry,MAX_TRACE_BYTES} from './trace.ts';
import {GearFailure} from '../reliability/failure.ts';

export function inspectTraceFile(path:string,signal?:AbortSignal){
  let fd:number|undefined;
  try{
    const before=lstatSync(path);
    if(!before.isFile()||before.size>MAX_TRACE_BYTES)throw new Error();
    fd=openSync(path,constants.O_RDONLY|(constants.O_NONBLOCK??0)|(constants.O_NOFOLLOW??0));
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.dev!==before.dev||stat.ino!==before.ino||stat.size>MAX_TRACE_BYTES)throw new Error();
    const buffer=Buffer.alloc(MAX_TRACE_BYTES+1);
    let used=0;
    while(used<buffer.length){
      if(signal?.aborted)throw new GearFailure('cancelled','La lectura de telemetría fue cancelada.');
      const n=readSync(fd,buffer,used,buffer.length-used,null);
      if(!n)break;
      used+=n;
    }
    if(used>MAX_TRACE_BYTES)throw new Error();
    const text=new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,used));
    return inspectTelemetry(text,signal);
  }catch(error){
    if(signal?.aborted)throw new GearFailure('cancelled','La lectura de telemetría fue cancelada.');
    // Never leak path, OS diagnostics or JSON content. Preserve only closed parser diagnostics.
    if(error instanceof Error&&(/^(Evento de telemetría inválido en línea [1-9][0-9]*\.|No se encontraron eventos de telemetría\.|Demasiados eventos de telemetría\.|Demasiadas invocaciones de telemetría\.|Entrada de telemetría demasiado grande\.)$/.test(error.message)))throw error;
    throw new Error('No se pudo leer el archivo de telemetría UTF-8 regular (máximo 8 MiB).');
  }finally{if(fd!==undefined)closeSync(fd);}
}
