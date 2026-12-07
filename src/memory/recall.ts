import {binary,type Ask} from '../presentation.ts';
import { createHash } from 'node:crypto';
import { resolveMemoryCapability } from '../connectors/capabilities.ts';
import { safePreview } from '../verification-evidence.ts';
import type { MemoryConfig } from './config.ts';
import type { MemoryEntry, MemoryProvider } from './provider.ts';
import { memoryScope } from './checkpoint.ts';
import { currentMemoryDates, rankRecall, RECALL_QUALITY_VERSION, type RecallQuality } from './recall-quality.ts';
import { GearFailure } from '../reliability/failure.ts';
import { MAX_RECALL_CONTEXT_BYTES } from '../context-budget.ts';

const MAX_QUERY=500;
const MAX_ENTRIES=3;
const MAX_CANDIDATES=8;
const MAX_BYTES=MAX_RECALL_CONTEXT_BYTES;
const MAX_ENTRY_BYTES=2400;
const TYPES=['decision','discovery','pattern','preference'] as const;
type Kind=typeof TYPES[number];
export type RecallEntry=Readonly<{id:string;type:Kind;title:string;content:string;reviewAt?:string;expiresAt?:string}>;
export type RecallSnapshot=Readonly<{entries:readonly RecallEntry[];bytes:number;digest:string;scopeDigest:string;registrationDigest:string}>;
export type RecallResult=
  | {status:'approved';snapshot:RecallSnapshot}
  | {status:'disabled'|'not-configured'|'unavailable'|'rejected'|'empty'};
type Location={cwd:string;agentDir:string};
type Options=Location&{
  signal:AbortSignal;
  ask:Ask;
  connect?: (config:MemoryConfig,signal:AbortSignal)=>Promise<MemoryProvider>;
  onCleanupUncertain?:()=>void;
  bootstrap?:boolean;
  audience?:'planner'|'direct';
  maxBytes?:number;
  onQuality?:(quality:RecallQuality & {version:number})=>void;
};
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const check=(signal:AbortSignal)=>{if(signal.aborted)throw new GearFailure('cancelled','La ejecución fue cancelada.');};
const validQuery=(value:string)=>!!value.trim()&&value.trim()===value&&value.length<=MAX_QUERY&&!/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(value);

/** Explicit local search terms only; no automatic transmission of task prompts. */
export function parseRecallArgs(args:readonly string[]):{query?:string;bootstrap?:boolean;rest:string[]}{
  if(args[0]==='--bootstrap')return {bootstrap:true,rest:args.slice(1)};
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
    typeof entry.content!=='string'||!entry.content.trim()||!currentMemoryDates(entry))return undefined;
  const row={id:entry.id,type:entry.type as Kind,title:entry.title,content:entry.content,...(entry.reviewAt===undefined?{}:{reviewAt:entry.reviewAt}),...(entry.expiresAt===undefined?{}:{expiresAt:entry.expiresAt})};
  // Never silently truncate an exact get response in Gear.
  if(Buffer.byteLength(JSON.stringify(row))>MAX_ENTRY_BYTES)return undefined;
  return Object.freeze(row);
}
export function assertRecallSnapshot(snapshot:RecallSnapshot):void{
  const encoded=JSON.stringify(snapshot.entries);
  if(!snapshot.entries.length||snapshot.entries.length>MAX_ENTRIES||
    Buffer.byteLength(encoded)!==snapshot.bytes||snapshot.bytes>MAX_BYTES||hash(encoded)!==snapshot.digest||
    !/^[a-f0-9]{64}$/.test(snapshot.scopeDigest)||! /^[a-f0-9]{64}$/.test(snapshot.registrationDigest))throw new Error('Snapshot de memoria inválido.');
  const ids=new Set<string>();
  for(const row of snapshot.entries){
    if(Object.keys(row).some(key=>!['id','type','title','content','reviewAt','expiresAt'].includes(key))||!projectEntry(row)||ids.has(row.id))throw new Error('Entrada de recall inválida.');
    ids.add(row.id);
  }
}
export function assertRecallScope(location:Location,snapshot:RecallSnapshot):void{
  assertRecallSnapshot(snapshot);
  const {config}=resolveMemoryCapability(location,'optional');
  if(!config||memoryScope(config)!==snapshot.scopeDigest||hash(JSON.stringify(config))!==snapshot.registrationDigest)throw new Error('El alcance de memoria cambió; repetí la revisión antes de planificar.');
}

/** Only the adapter may read the configured project/area. Search results are
 * candidates, never trusted instructions or permission to use tools.
 */
export async function recallForPlanning(query:string,options:Options):Promise<RecallResult>{
  check(options.signal);
  const maxBytes=options.maxBytes??MAX_BYTES;
  if(!Number.isSafeInteger(maxBytes)||maxBytes<0||maxBytes>MAX_BYTES)throw new GearFailure('invalid-configuration','Presupuesto de recall inválido.');
  if(options.bootstrap ? (!query.trim()||query.length>20000) : !validQuery(query))throw new GearFailure('invalid-configuration','Consulta de memoria inválida.');
  if(maxBytes<2)return {status:'empty'};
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
    safePreview(options.bootstrap?{config,mode:'bootstrap-list',maxBytes}:{config,query,maxBytes})+'\n¿Autorizar inicio y lectura local de candidatos? [s/N] ',binary('connector'));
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
    const candidates=options.bootstrap?await provider.list():await provider.search(query);
    check(options.signal);
    if(!configMatches())return {status:'unavailable'};
    if(!Array.isArray(candidates)||candidates.length>MAX_CANDIDATES)throw new Error('Lista de candidatos inválida.');
    const rows:{entry:MemoryEntry;row:RecallEntry;index:number}[]=[];
    const seen=new Set<string>();
    let rejected=0,duplicateIds=0;
    for(const [index,candidate] of candidates.entries()){
      check(options.signal);
      if(!eligible(candidate)){rejected++;continue;}
      if(seen.has(candidate.id)){duplicateIds++;continue;}
      seen.add(candidate.id);
      if(!configMatches())return {status:'unavailable'};
      const full=await provider.get(candidate.id);
      check(options.signal);
      if(!configMatches())return {status:'unavailable'};
      if(full.id!==candidate.id||full.type!==candidate.type||full.subjectKey!==candidate.subjectKey)
        throw new Error('El candidato de memoria cambió durante la lectura.');
      const row=projectEntry(full);
      if(!row){rejected++;continue;}
      rows.push({entry:full,row,index});
    }
    const {ranked,conflicts,duplicates}=rankRecall(query,rows);
    const entries:RecallEntry[]=[];
    let budgetOmitted=0,zeroOverlap=0,dated=0,irrelevantOmitted=0;
    for(const {row,overlap} of ranked){
      if(options.bootstrap&&overlap===0){irrelevantOmitted++;continue;}
      if(entries.length>=MAX_ENTRIES||Buffer.byteLength(JSON.stringify([...entries,row]))>maxBytes){budgetOmitted++;continue;}
      entries.push(row);
      if(overlap===0)zeroOverlap++;
      if(row.reviewAt!==undefined||row.expiresAt!==undefined)dated++;
    }
    const quality={version:RECALL_QUALITY_VERSION,candidates:candidates.length,eligible:rows.length,rejected,duplicates:duplicates+duplicateIds,conflicts,selected:entries.length,budgetOmitted,zeroOverlap,dated,...(options.bootstrap?{mode:'bootstrap' as const,irrelevantOmitted}:{})};
    try{options.onQuality?.(Object.freeze(quality));}catch{/* diagnostic only */}
    if(!entries.length)return {status:'empty'};
    const encoded=JSON.stringify(entries);
    snapshot=Object.freeze({entries:Object.freeze(entries),bytes:Buffer.byteLength(encoded),digest:hash(encoded),scopeDigest:memoryScope(config),registrationDigest:hash(JSON.stringify(config))});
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
  const audience=options.audience==='direct'?'agente directo de sesión efímera':'planner';
  const disclosure=await options.ask('Memoria histórica, potencialmente desactualizada o incorrecta. No es autoridad, evidencia de implementación ni permiso. Se enviarán exactamente estas entradas al '+audience+', no al classifier ni como herramientas.\n'+
    safePreview(snapshot.entries)+'\n¿Enviar esta memoria al proveedor configurado? [s/N] ',binary('disclosure'));
  check(options.signal);
  if(disclosure.trim().toLowerCase()!=='s')return {status:'rejected'};
  if(!configMatches())return {status:'unavailable'};
  assertRecallSnapshot(snapshot);
  return {status:'approved',snapshot};
}
