import { randomUUID } from 'node:crypto';
import { relative, isAbsolute, sep } from 'node:path';
import { resolveMemoryCapability } from '../connectors/capabilities.ts';
import type { MemoryConfig } from './config.ts';
import type { MemoryDraft, MemoryProvider } from './provider.ts';
import { safePreview } from '../verification-evidence.ts';
import { GearFailure } from '../reliability/failure.ts';

const kinds=['decision','discovery','pattern','preference'] as const;
type Kind=typeof kinds[number];
export type CaptureInput=Readonly<{type:Kind;title:string;content:string}>;
export function parseCapture(args:readonly string[]):CaptureInput{
  const [type,title,content]=args;
  if(args.length!==3||!kinds.includes(type as Kind)||!title?.trim()||title.trim()!==title||title.length>160||
    !content?.trim()||content.trim()!==content||Buffer.byteLength(content)>1800||
    /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(title)||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(content)||
    Buffer.byteLength(JSON.stringify({id:'x'.repeat(200),type,title,content}))>2400)
    throw new GearFailure('invalid-configuration','Uso: your-gear memory capture decision|discovery|pattern|preference "título" "contenido técnico breve" (máx. 1800 bytes de contenido).');
  return Object.freeze({type:type as Kind,title,content});
}
type Options={cwd:string;agentDir:string;signal:AbortSignal;interactive:boolean;
  approve:(description:string)=>Promise<boolean>;
  connect?:(config:MemoryConfig,signal:AbortSignal)=>Promise<MemoryProvider>;
  onUncertain?:()=>void};
function outside(cwd:string,path:string){
  const rel=relative(cwd,path);
  return isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep);
}

/** A user-authored note, never automatic extraction from prompts or tool results. */
export async function captureMemory(input:CaptureInput,options:Options){
  const approvedInput=parseCapture([input.type,input.title,input.content]);
  const check=()=>{if(options.signal.aborted)throw new GearFailure('cancelled','La ejecución fue cancelada.');};
  check();
  if(!options.interactive)throw new Error('La captura requiere terminal interactiva.');
  const {config}=resolveMemoryCapability(options,'required');
  if(!config)throw new GearFailure('connector-unavailable','Memoria no configurada o deshabilitada.');
  if(!outside(config.cwd,config.command)||!outside(config.cwd,config.database))
    throw new Error('El binario y la base de memoria deben estar fuera del workspace editable.');
  const draft:MemoryDraft={...approvedInput,subjectKey:'your-gear:curated:'+randomUUID()};
  const matches=()=>{
    check();
    const current=resolveMemoryCapability(options,'required').config;
    if(!current||JSON.stringify(current)!==JSON.stringify(config))throw new Error('La configuración de memoria cambió; no se iniciarán más operaciones.');
  };
  if(!await options.approve('iniciar memoria local para capturar una nota técnica (el binario puede migrar la base, no es sandbox):\n'+safePreview(config))){
    check();return {status:'rejected' as const};
  }
  matches();
  if(!await options.approve('guardar exactamente esta nota en el proyecto/área autorizados; revisá secretos y datos sensibles. No se guardarán prompts, sesiones ni resultados de herramientas:\n'+safePreview(draft))){
    check();return {status:'rejected' as const};
  }
  matches();
  let provider:MemoryProvider|undefined,started=false,finished=false,attemptedSave=false,verified=false;
  try{
    const connect=options.connect??(async(c,s)=>(await import('./ytk.ts')).connectYtk(c,s,true));
    matches();
    provider=await connect(config,options.signal);
    matches();
    // The start itself may have effects even if its response is lost.
    started=true;
    const session=await provider.start();
    matches();
    attemptedSave=true;
    const id=await provider.save(session.id,draft);
    matches();
    if(!/^[a-zA-Z0-9_-]{1,200}$/.test(id))throw new Error('ID de memoria no válido.');
    const saved=await provider.get(id);
    if(saved.id!==id||saved.type!==draft.type||
      saved.subjectKey!==draft.subjectKey||saved.title!==draft.title||saved.content!==draft.content)
      throw new Error('La nota no pudo confirmarse por lectura exacta.');
    verified=true;
    matches();
    await provider.finish(session.id);
    finished=true;
    check();
    return {status:'stored' as const,id};
  }catch(error){
    if(started&&!finished)options.onUncertain?.();
    if(attemptedSave&&!verified)throw new GearFailure('connector-unavailable','Guardado de memoria incierto; inspeccioná la base antes de repetir. No se reintenta automáticamente.');
    if(verified&&!finished)throw new GearFailure('connector-unavailable','Nota confirmada, pero cierre de sesión incierto; no repitas el guardado.');
    check();
    throw error;
  }finally{
    if(provider)try{await provider.close();}
    catch{
      options.onUncertain?.();
      throw new GearFailure('connector-unavailable','Cierre de memoria incierto; revisá la base antes de repetir.');
    }
  }
}
