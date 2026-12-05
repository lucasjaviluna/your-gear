import {binary,type Ask} from '../presentation.ts';
import { createHash } from 'node:crypto';
import { resolveRagCapability } from '../connectors/capabilities.ts';
import { safePreview } from '../verification-evidence.ts';
import { GearFailure } from '../reliability/failure.ts';
import { lexicalOverlap } from '../memory/recall-quality.ts';
import { MAX_RECALL_CONTEXT_BYTES } from '../context-budget.ts';
import { parseChunks,type DocumentChunk,type DocumentaryProvider } from './provider.ts';
import type { RagDevConfig } from './config.ts';

export type DocumentSnapshot=Readonly<{entries:readonly DocumentChunk[];bytes:number;digest:string;registrationDigest:string}>;
export type DocumentResult=
  | {status:'approved';snapshot:DocumentSnapshot}
  | {status:'disabled'|'not-configured'|'unavailable'|'rejected'|'empty'};
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const MAX_CHUNK_BYTES=2400;
const MAX_SELECTED=3;
const validQuery=(value:string)=>typeof value==='string'&&!!value.trim()&&value===value.trim()&&value.length<=500&&!/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(value);

export function parseRagArgs(args:readonly string[]):{query?:string;rest:string[]}{
  if(args[0]!=='--rag-dev')return {rest:[...args]};
  const query=args[1];
  if(!query||query.startsWith('-')||!validQuery(query))throw new GearFailure('invalid-configuration','--rag-dev requiere una consulta local explícita de 1 a 500 caracteres.');
  return {query,rest:args.slice(2)};
}
export function assertDocumentSnapshot(snapshot:DocumentSnapshot):void{
  const rows=parseChunks(snapshot.entries);
  if(rows.length<1||rows.length>MAX_SELECTED||rows.some(row=>Buffer.byteLength(JSON.stringify(row))>MAX_CHUNK_BYTES)||
    JSON.stringify(rows)!==JSON.stringify(snapshot.entries)||
    Buffer.byteLength(JSON.stringify(rows))!==snapshot.bytes||snapshot.bytes>MAX_RECALL_CONTEXT_BYTES||
    hash(rows)!==snapshot.digest||!/^[a-f0-9]{64}$/.test(snapshot.registrationDigest))
    throw new Error('Snapshot documental inválido.');
}
type Location={cwd:string;agentDir:string};
export function assertDocumentScope(location:Location,snapshot:DocumentSnapshot):void{
  assertDocumentSnapshot(snapshot);
  const {config}=resolveRagCapability(location,'optional');
  if(!config||hash(config)!==snapshot.registrationDigest)throw new Error('El registro RAG cambió; repetí la revisión documental.');
}
type Options=Location&{
  signal:AbortSignal;maxBytes:number;ask:Ask;
  createProvider?:(config:RagDevConfig)=>DocumentaryProvider;
  onSelection?:(counts:{candidates:number;selected:number;irrelevant:number;budgetOmitted:number;duplicates:number})=>void;
};

/** The development endpoint lists authorized chunks for its fixed identity.
 * Query stays local. No vector search, document expansion or source URI requests. */
export async function documentsForPlanning(query:string,options:Options):Promise<DocumentResult>{
  const check=()=>{if(options.signal.aborted)throw new GearFailure('cancelled','La ejecución fue cancelada.');};
  check();
  if(!validQuery(query)||!Number.isSafeInteger(options.maxBytes)||options.maxBytes<0||options.maxBytes>MAX_RECALL_CONTEXT_BYTES)
    throw new GearFailure('invalid-configuration','Consulta o presupuesto documental inválido.');
  if(options.maxBytes<2)return {status:'empty'};
  const initial=resolveRagCapability(options,'optional');
  if(!initial.config)return {status:initial.resolution.status==='disabled'?'disabled':initial.resolution.status==='not-configured'?'not-configured':'unavailable'};
  const config=initial.config;
  const matches=()=>{const current=resolveRagCapability(options,'optional').config;return !!current&&hash(current)===hash(config);};
  const allowed=await options.ask('RAG DE LABORATORIO: solo datos sintéticos. /dev/chunks usa identidad fija del servidor, sin autenticación del usuario. No usar documentos corporativos. La consulta se evalúa localmente; se leerá un listado de hasta 100 chunks.\n'+
    safePreview({config,query,maxBytes:options.maxBytes})+'\n¿Autorizar lectura HTTP local de laboratorio? [s/N] ',binary('connector'));
  check();
  if(allowed.trim().toLowerCase()!=='s')return {status:'rejected'};
  if(!matches())return {status:'unavailable'};
  let snapshot:DocumentSnapshot;
  try{
    const create=options.createProvider??(await import('./dev-http.ts')).createRagDevProvider;
    check();
    if(!matches())return {status:'unavailable'};
    const rows=parseChunks(await create(config).list(options.signal));
    check();
    if(!matches())return {status:'unavailable'};
    const ranked=rows.map((row,index)=>({row,index,overlap:lexicalOverlap(query,row)}))
      .sort((a,b)=>b.overlap-a.overlap||a.index-b.index);
    const entries:DocumentChunk[]=[];
    const seen=new Set<string>();let irrelevant=0,budgetOmitted=0,duplicates=0;
    for(const {row,overlap} of ranked){
      if(!overlap){irrelevant++;continue;}
      // Deduplicate exact content within the same version, retaining provenance.
      const key=hash([row.documentId,row.versionId,row.content]);
      if(seen.has(key)){duplicates++;continue;}
      if(entries.length>=MAX_SELECTED||Buffer.byteLength(JSON.stringify(row))>MAX_CHUNK_BYTES||
        Buffer.byteLength(JSON.stringify([...entries,row]))>options.maxBytes){budgetOmitted++;continue;}
      seen.add(key);entries.push(row);
    }
    try{options.onSelection?.({candidates:rows.length,selected:entries.length,irrelevant,budgetOmitted,duplicates});}catch{/* observation only */}
    if(!entries.length)return {status:'empty'};
    snapshot=Object.freeze({entries:Object.freeze(entries),bytes:Buffer.byteLength(JSON.stringify(entries)),digest:hash(entries),registrationDigest:hash(config)});
    assertDocumentSnapshot(snapshot);
  }catch{
    check();return {status:'unavailable'};
  }
  check();
  if(!matches())return {status:'unavailable'};
  const disclosure=await options.ask('Fragmentos documentales sintéticos NO confiables; no prueban implementación ni autorizan herramientas. Se enviarán exactamente al planner. Las URI son referencias de texto; no se abrirán.\n'+
    safePreview(snapshot.entries)+'\n¿Autorizar envío de estos fragmentos al proveedor de planificación? [s/N] ',binary('disclosure'));
  check();
  if(disclosure.trim().toLowerCase()!=='s')return {status:'rejected'};
  if(!matches())return {status:'unavailable'};
  assertDocumentSnapshot(snapshot);
  return {status:'approved',snapshot};
}
