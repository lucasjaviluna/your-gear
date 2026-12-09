import {createHash} from 'node:crypto';
import {lstatSync,mkdirSync,mkdtempSync,realpathSync,renameSync,rmSync,rmdirSync,writeFileSync,type Stats} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {directory} from '../configuration/file.ts';
import {ytkCatalog} from './catalog.ts';
import {downloadVerifiedYtkRelease,type ReleaseHop} from './release-download.ts';
import {extractYtkBinary} from './release-archive.ts';
import type {ReleaseTrust} from './release-verifier.ts';

export type InstallPhase='metadata'|'archive'|'verified'|'extracting'|'publishing';
export type ApprovedRelease=Readonly<{version:string;trust:ReleaseTrust;binarySha256?:string}>;
/** Distributor-controlled, not a setting. No production key/version approved yet.
 * Never populate this from a downloaded .pub, workspace or environment. */
export function approvedYtkRelease(_version?:string):ApprovedRelease|undefined{return undefined;}
/** Read-only preflight shared by UI and installer. No trust is inferred from published assets. */
export function ytkInstallBlockReason(platform:string=process.platform,arch:string=process.arch,approval:ApprovedRelease|undefined=approvedYtkRelease()):string|undefined{
  const catalog=ytkCatalog(platform,arch,approval?.version);
  if(!catalog.target)return 'Plataforma no soportada por el catálogo.';
  if(!approval||approval.version!==catalog.version||!/^[a-f0-9]{64}$/.test(approval.trust.publicKeySha256))
    return 'Falta release compatible y raíz de confianza independiente aprobada.';
  return undefined;
}
type Options={agentDir:string;signal:AbortSignal;interactive:boolean;
  approve:(description:string)=>Promise<boolean>;onPhase?:(phase:InstallPhase)=>void};
const failure=()=>new Error('Instalación YTK bloqueada: slot ocupado, ruta insegura, cancelación o error de publicación.');
const check=(signal:AbortSignal)=>{if(signal.aborted)throw failure();};
function stat(path:string){try{return lstatSync(path);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw failure();}}
const same=(a:Stats|undefined,b:Stats)=>!!a&&a.isDirectory()&&!a.isSymbolicLink()&&a.dev===b.dev&&a.ino===b.ino;
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');

/** Internal install transaction; only a distributor-reviewed approval can
 * enter it from production. Injected approvals/transport are for tests only. */
export async function installYtk(options:Options,approval:ApprovedRelease|undefined=approvedYtkRelease(),hop?:ReleaseHop){
  const catalog=ytkCatalog(process.platform,process.arch,approval?.version),target=catalog.target;
  const blocked=ytkInstallBlockReason(process.platform,process.arch,approval);
  if(blocked||!target||!approval)return {status:'blocked' as const,reason:blocked??'Falta release compatible y raíz de confianza independiente aprobada.'};
  const trust={publicKeySha256:approval.trust.publicKeySha256};
  if(!options.interactive)return {status:'blocked' as const,reason:'Instalación requiere aprobación interactiva.'};
  const {agentDir,signal}=options;
  check(signal);if(!isAbsolute(agentDir))throw failure();
  const root=join(agentDir,'components'),component=join(root,'ytk-memory'),slot=join(component,catalog.version);
  // Inspect existing ancestors without creating anything before approval.
  const paths=[agentDir,root,component];
  const before=paths.map(p=>directory(p,true));
  if(stat(slot))return {status:'blocked' as const,reason:'Slot versionado existente; no se sobrescribe ni se repara automáticamente.'};
  const preview='Instalar binario YTK administrado '+catalog.version+' ('+target.platform+'/'+target.arch+')\n'+
    JSON.stringify({source:'https://github.com/'+catalog.repository+'/releases/tag/v'+catalog.version,asset:target.asset,
      destination:slot,publicKeySha256:trust.publicKeySha256},null,2)+
    '\nDescarga HTTPS, extracción y publicación local. No ejecuta YTK, crea bases, modifica registro ni activa memoria.';
  if(!await options.approve(preview))return {status:'rejected' as const};
  check(signal);
  for(let i=0;i<paths.length;i++){
    const now=directory(paths[i],true);
    if(before[i]?!same(now,before[i]!):now!==undefined)throw failure();
  }
  const identities=paths.map(p=>directory(p,true,true)!);
  const canonical=realpathSync(component),lock=join(component,'.install-lock');
  // Cooperating installs are serialized; a stale lock needs manual inspection.
  try{mkdirSync(lock,{mode:0o700});}catch{throw failure();}
  const lockId=lstatSync(lock);
  let staging:string|undefined,stageId:Stats|undefined;
  const current=()=>paths.every((p,i)=>same(directory(p,true),identities[i]))&&realpathSync(component)===canonical&&same(stat(lock),lockId);
  const phase=(p:InstallPhase)=>{check(signal);try{options.onPhase?.(p);}catch{/* display only */}check(signal);};
  try{
    if(!current()||stat(slot))throw failure();
    const result=await downloadVerifiedYtkRelease({trust,signal,version:catalog.version,onPhase:phase},hop);
    if(!current()||stat(slot))throw failure();
    phase('extracting');
    const binary=extractYtkBinary(result.archive);
    check(signal);
    if(!current()||stat(slot))throw failure();
    const binarySha256=sha(binary);
    if(approval.binarySha256!==undefined&&binarySha256!==approval.binarySha256)throw failure();
    staging=mkdtempSync(join(component,'.stage-'));
    stageId=lstatSync(staging);
    writeFileSync(join(staging,target.binary),binary,{flag:'wx',mode:0o700});
    writeFileSync(join(staging,'installation.json'),JSON.stringify({schema:1,version:catalog.version,
      platform:target.platform,arch:target.arch,binary:target.binary,binarySha256,archiveSha256:result.verification.sha256,
      publicKeySha256:trust.publicKeySha256},null,2)+'\n',{flag:'wx',mode:0o600});
    phase('publishing');
    if(!current()||!same(stat(staging),stageId)||stat(slot))throw failure();
    // Same filesystem rename, never intentionally replace an existing slot.
    renameSync(staging,slot);staging=undefined;
    return {status:'installed' as const,version:catalog.version,binarySha256,registered:false,activated:false};
  }finally{
    // Never recursively clean a path whose identity was replaced.
    if(current()){
      if(staging&&stageId&&same(stat(staging),stageId))rmSync(staging,{recursive:true,force:false});
      rmdirSync(lock);
    }
  }
}
