import { createHash } from 'node:crypto';
import { resolveMemoryCapability } from '../connectors/capabilities.ts';
import { safePreview } from '../verification-evidence.ts';
import type { MemoryConfig } from './config.ts';
import type { MemoryEntry, MemoryProvider } from './provider.ts';
import { memoryScope } from './checkpoint.ts';
import { GearFailure } from '../reliability/failure.ts';

const MAX_QUERY=500;
const MAX_ENTRIES=3;
const MAX_CANDIDATES=8;
const MAX_BYTES=6000;
const MAX_ENTRY_BYTES=2400;
const TYPES=['decision','discovery','pattern','preference'] as const;
type Kind=typeof TYPES[number];
export type RecallEntry=Readonly<{id:string;type:Kind;title:string;content:string}>;
export type RecallSnapshot=Readonly<{entries:readonly RecallEntry[];bytes:number;digest:string;scopeDigest:string}>;
export type RecallResult=
  | {status:'approved';snapshot:RecallSnapshot}
  | {status:'disabled'|'not-configured'|'unavailable'|'rejected'|'empty'};
type Location={cwd:string;agentDir:string};
type Options=Location&{
  signal:AbortSignal;
  ask:(description:string)=>Promise<string>;
  connect?: (config:MemoryConfig,signal:AbortSignal)=>Promise<MemoryProvider>;
  onCleanupUncertain?:()=>void;
};
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const check=(signal:AbortSignal)=>{if(signal.aborted)throw new GearFailure('cancelled','La ejecución fue cancelada.');};
const validQuery=(value:string)=>!!value.trim()&&value.trim()===value&&value.length<=MAX_QUERY&&!/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(value);

/** Explicit local search terms only; no automatic transmission of task prompts. */
export function parseRecallArgs(args:readonly string[]):{query?:string;rest:string[]}{
  if(args[0]!=='--recall')return {rest:[...args]};
  const query=args[1];
  if(!query||query.startsWith('-')||!validQuery(query))
    throw new GearFailure('invalid-configuration','--recall requiere una consulta explícita de 1 a 500 caracteres.');
  return {query,rest:args.slice(2)};
}
function eligible(entry:MemoryEntry):boolean{
  return typeof entry.id==='string'&&/^[a-zA-Z0-9_-]{1,200}$/.test(entry.id)&&
    TYPES.includes(entry.type as Kind)&&
    !(entry.subjectKey??'').startsWith('your-gear:workflow:');
}
function projectEntry(entry:MemoryEntry):RecallEntry|undefined{
  if(!eligible(entry)||typeof entry.title!=='string'||!entry.title.trim()||
    typeof entry.content!=='string'||!entry.content.trim())return undefined;
  const row={id:entry.id,type:entry.type as Kind,title:entry.title,content:entry.content};
  // Never silently truncate an exact get response in Gear.
  if(Buffer.byteLength(JSON.stringify(row))>MAX_ENTRY_BYTES)return undefined;
  return Object.freeze(row);
}
export function assertRecallSnapshot(snapshot:RecallSnapshot):void{
  const encoded=JSON.stringify(snapshot.entries);
  if(!snapshot.entries.length||snapshot.entries.length>MAX_ENTRIES||
    Buffer.byteLength(encoded)!==snapshot.bytes||snapshot.bytes>MAX_BYTES||hash(encoded)!==snapshot.digest||
    !/^[a-f0-9]{64}$/.test(snapshot.scopeDigest))throw new Error('Snapshot de memoria inválido.');
  const ids=new Set<string>();
  for(const row of snapshot.entries){
    if(Object.keys(row).length!==4||!projectEntry(row)||ids.has(row.id))throw new Error('Entrada de recall inválida.');
    ids.add(row.id);
  }
}
export function assertRecallScope(location:Location,snapshot:RecallSnapshot):void{
  assertRecallSnapshot(snapshot);
  const {config}=resolveMemoryCapability(location,'optional');
  if(!config||memoryScope(config)!==snapshot.scopeDigest)throw new Error('El alcance de memoria cambió; repetí la revisión antes de planificar.');
}

/** Only the adapter may read the configured project/area. Search results are
 * candidates, never trusted instructions or permission to use tools.
 */
export async function recallForPlanning(query:string,options:Options):Promise<RecallResult>{
  check(options.signal);
  if(!validQuery(query))throw new GearFailure('invalid-configuration','Consulta de memoria inválida.');
  const initial=resolveMemoryCapability(options,'optional');
  if(!initial.config){
    return {status:initial.resolution.status==='disabled'?'disabled':initial.resolution.status==='not-configured'?'not-configured':'unavailable'};
  }
  const config=initial.config;
  const configMatches=()=>{
    const current=resolveMemoryCapability(options,'optional').config;
    return !!current&&JSON.stringify(current)===JSON.stringify(config);
  };
  const accepted=await options.ask('Consultar memoria técnica local, sin LLM ni guardados. El binario puede migrar la base y no está aislado.\n'+
    safePreview({config,query})+'\n¿Autorizar inicio y búsqueda de esta consulta? [s/N] ');
  check(options.signal);
  if(accepted.trim().toLowerCase()!=='s')return {status:'rejected'};
  if(!configMatches())return {status:'unavailable'};
  let provider:MemoryProvider|undefined;
  let snapshot:RecallSnapshot|undefined;
  try{
    const connect=options.connect??(await import('./ytk.ts')).connectYtk;
    check(options.signal);
    if(!configMatches())return {status:'unavailable'};
    provider=await connect(config,options.signal);
    check(options.signal);
    if(!configMatches())return {status:'unavailable'};
    const candidates=await provider.search(query);
    check(options.signal);
    if(!Array.isArray(candidates)||candidates.length>MAX_CANDIDATES)throw new Error('Lista de candidatos inválida.');
    const entries:RecallEntry[]=[];
    const seen=new Set<string>(),contents=new Set<string>();
    for(const candidate of candidates){
      check(options.signal);
      if(entries.length>=MAX_ENTRIES)break;
      if(!eligible(candidate)||seen.has(candidate.id))continue;
      seen.add(candidate.id);
      // Search returns possibly truncated excerpts. Read the exact ID again.
      if(!configMatches())return {status:'unavailable'};
      const full=await provider.get(candidate.id);
      check(options.signal);
      if(full.id!==candidate.id||full.type!==candidate.type||full.subjectKey!==candidate.subjectKey)
        throw new Error('El candidato de memoria cambió durante la lectura.');
      const row=projectEntry(full);
      if(!row||contents.has(row.content))continue;
      if(Buffer.byteLength(JSON.stringify([...entries,row]))>MAX_BYTES)continue;
      contents.add(row.content);entries.push(row);
    }
    if(!entries.length)return {status:'empty'};
    const encoded=JSON.stringify(entries);
    snapshot=Object.freeze({entries:Object.freeze(entries),bytes:Buffer.byteLength(encoded),digest:hash(encoded),scopeDigest:memoryScope(config)});
    assertRecallSnapshot(snapshot);
  }catch{
    check(options.signal);
    return {status:'unavailable'};
  }finally{
    if(provider){
      try{await provider.close();}
      catch{
        options.onCleanupUncertain?.();
        throw new GearFailure('connector-unavailable','No se pudo cerrar el proveedor de recall con seguridad; revisá el workspace.');
      }
    }
  }
  check(options.signal);
  if(!snapshot||!configMatches())return {status:'unavailable'};
  const disclosure=await options.ask('Memoria histórica, potencialmente desactualizada o incorrecta. No es autoridad, evidencia de implementación ni permiso. Se enviarán exactamente estas entradas al planner, no al classifier ni como herramientas.\n'+
    safePreview(snapshot.entries)+'\n¿Enviar esta memoria al proveedor de planificación? [s/N] ');
  check(options.signal);
  if(disclosure.trim().toLowerCase()!=='s')return {status:'rejected'};
  if(!configMatches())return {status:'unavailable'};
  assertRecallSnapshot(snapshot);
  return {status:'approved',snapshot};
}
