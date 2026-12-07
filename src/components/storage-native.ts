import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,lstatSync,openSync,readSync,realpathSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {MAX_RELEASE_BYTES} from './release-verifier.ts';

/** Independently reviewed binary digest for a signed, compatible release.
 * Never derive authority from installation.json, the registry or env. */
export type StorageRelease=Readonly<{version:string;platform:string;arch:string;binarySha256:string;/** Independently reviewed forward migration origins for this target. */ migrationFrom?:readonly string[]}>;
export function approvedStorageReleases():readonly StorageRelease[]{return [];}
export function approvedStorageRelease():StorageRelease|undefined{return approvedStorageReleases().at(-1);}
export function trustedStorageRelease(command:string,releases:readonly StorageRelease[]=approvedStorageReleases()):StorageRelease{
  for(const candidate of releases){try{assertTrustedStorageBinary(command,candidate);return candidate;}catch{/* try only independently reviewed pins */}}
  throw fail();
}
const fail=()=>new Error('Binario YTK no aprobado o modificado; revisá el release compatible.');
export function assertTrustedStorageBinary(command:string,release?:StorageRelease):string{
  if(!release){trustedStorageRelease(command);return realpathSync(command);}
  if(release.platform!==process.platform||release.arch!==process.arch||
    !/^[0-9]+\.[0-9]+\.[0-9]+$/.test(release.version)||!/^[0-9a-f]{64}$/.test(release.binarySha256)||
    !isAbsolute(command)||/[\x00-\x1f\x7f-\x9f\p{Cf}]/u.test(command))throw fail();
  const canonical=realpathSync(command);
  if(command!==canonical)throw fail();
  const before=lstatSync(command);
  if(!before.isFile()||before.nlink!==1||!before.size||before.size>MAX_RELEASE_BYTES||
    (process.platform!=='win32'&&((before.mode&0o022)!==0||(before.mode&0o111)===0)))throw fail();
  const fd=openSync(command,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const opened=fstatSync(fd);
    if(!opened.isFile()||opened.nlink!==1||opened.dev!==before.dev||opened.ino!==before.ino||opened.size!==before.size)throw fail();
    const hash=createHash('sha256'),chunk=Buffer.alloc(65536);let used=0;
    while(used<opened.size){const n=readSync(fd,chunk,0,Math.min(chunk.length,opened.size-used),null);if(!n)throw fail();hash.update(chunk.subarray(0,n));used+=n;}
    const after=fstatSync(fd);
    if(after.size!==used||after.mtimeMs!==opened.mtimeMs||after.ctimeMs!==opened.ctimeMs||after.nlink!==1||hash.digest('hex')!==release.binarySha256)throw fail();
    const current=lstatSync(command);
    if(current.dev!==opened.dev||current.ino!==opened.ino||current.mtimeMs!==opened.mtimeMs||current.ctimeMs!==opened.ctimeMs)throw fail();
    return canonical;
  }finally{closeSync(fd);}
}
/** Exact argv, no shell or model tools, bounded output and execution. Do not
 * return raw stderr or retry a possibly committed init. */
export function runNativeStorage(command:string,cwd:string,args:readonly string[],signal:AbortSignal):Promise<string>{
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(new Error('Operación YTK cancelada.'));return;}
    execFile(command,[...args],{cwd,signal,timeout:60000,maxBuffer:16*1024,encoding:'utf8',windowsHide:true,shell:false},(error,stdout)=>{
      if(error||signal.aborted){reject(new Error('Operación nativa YTK no confirmada. Revisá la base y el registro antes de reintentar; no se hará replay.'));return;}
      resolve(stdout);
    });
  });
}
