import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GearFailure } from './failure.ts';

const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
type Owner={token:string;pid:number};
function missing(error:unknown){return (error as NodeJS.ErrnoException)?.code==='ENOENT';}
function directory(path:string,create=false){
  if(create)mkdirSync(path,{recursive:true,mode:0o700});
  const stat=lstatSync(path);
  if(!stat.isDirectory()||stat.isSymbolicLink())throw new GearFailure('workspace-lock-uncertain','Directorio de exclusión no permitido.');
  return stat;
}
function location(cwd:string,agentDir:string,create=false){
  const canonical=realpathSync(cwd);
  const key=createHash('sha256').update(process.platform==='win32'?canonical.toLowerCase():canonical).digest('hex');
  const root=join(agentDir,'workspace-locks');
  const path=join(root,key);
  try{directory(agentDir,create);directory(root,create);}
  catch(error){if(!create&&missing(error))return {path,exists:false};throw error;}
  return {path,exists:true};
}
function ownerAt(path:string):Owner{
  directory(path);
  const marker=join(path,'owner.json'),stat=lstatSync(marker);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||stat.size>512)throw new Error('Marcador inválido.');
  const fd=openSync(marker,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const opened=fstatSync(fd);
    if(!opened.isFile()||opened.nlink!==1||opened.dev!==stat.dev||opened.ino!==stat.ino||opened.size>512)throw new Error('Marcador cambió.');
    const buffer=Buffer.alloc(513);let total=0;
    while(total<buffer.length){const n=readSync(fd,buffer,total,buffer.length-total,null);if(!n)break;total+=n;}
    if(total>512)throw new Error('Marcador inválido.');
    const value=JSON.parse(buffer.subarray(0,total).toString('utf8')) as Owner;
    if(!value||Object.keys(value).length!==2||typeof value.token!=='string'||!UUID.test(value.token)||!Number.isSafeInteger(value.pid)||value.pid<1)throw new Error('Marcador inválido.');
    return {token:value.token,pid:value.pid};
  }finally{closeSync(fd);}
}

/** Read-only diagnosis. A PID is a hint, not proof that an owner or descendants exited. */
export function workspaceLockStatus(cwd:string,agentDir:string){
  const {path,exists}=location(cwd,agentDir);
  if(!exists)return {status:'free' as const,path};
  try{directory(path);}
  catch(error){if(missing(error))return {status:'free' as const,path};return {status:'uncertain' as const,path};}
  try{return {status:'locked' as const,path,pid:ownerAt(path).pid};}
  catch{return {status:'uncertain' as const,path};}
}

/** Atomic mkdir is the acquisition boundary. No TTL, PID-based stealing or auto-unlock.
 * A crashed owner leaves a marker for deliberate manual reconciliation.
 */
export function acquireWorkspaceLock(cwd:string,agentDir:string,signal?:AbortSignal){
  if(signal?.aborted)throw new GearFailure('cancelled','La ejecución fue cancelada.');
  const {path}=location(cwd,agentDir,true);
  try{mkdirSync(path,{mode:0o700});}
  catch(error){
    if((error as NodeJS.ErrnoException).code==='EEXIST')throw new GearFailure('workspace-busy','Workspace ocupado o con lock anterior sin reconciliar. Consultá your-gear workspace status.');
    throw error;
  }
  const original=directory(path),owner={token:randomUUID(),pid:process.pid};
  try{writeFileSync(join(path,'owner.json'),JSON.stringify(owner)+'\n',{flag:'wx',mode:0o600});}
  catch{throw new GearFailure('workspace-lock-uncertain','No se pudo registrar el propietario; se conserva el lock para revisión.');}
  let released=false;
  return {
    release(){
      if(released)return;
      try{
        const current=directory(path);
        if(current.dev!==original.dev||current.ino!==original.ino||ownerAt(path).token!==owner.token)
          throw new Error('Propietario cambió.');
        unlinkSync(join(path,'owner.json'));
        rmdirSync(path); // never recursively delete unknown files
        released=true;
      }catch{throw new GearFailure('workspace-lock-uncertain','No se pudo liberar el lock con seguridad; revisá el workspace antes de continuar.');}
    },
  };
}
export type WorkspaceLock=ReturnType<typeof acquireWorkspaceLock>;
