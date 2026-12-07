import {createHash,randomUUID} from 'node:crypto';
import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readSync,realpathSync,readdirSync,renameSync,rmdirSync,writeFileSync,type Stats} from 'node:fs';
import {isAbsolute,join,relative,resolve,sep} from 'node:path';
import {directory,readConfigSnapshot} from '../configuration/file.ts';
import {requireMemoryEnabled,memoryWorkspaceKey} from '../connectors/policy.ts';
import {readMemoryConfig,readMemoryRegistration} from '../memory/config.ts';
import {acquireWorkspaceLock} from '../reliability/workspace-lock.ts';
import {approvedStorageRelease,approvedStorageReleases,trustedStorageRelease,assertTrustedStorageBinary,runNativeStorage,type StorageRelease} from './storage-native.ts';
import {ytkCatalog} from './catalog.ts';
import {inspectYtkMaintenance} from './maintenance.ts';
import {approvedYtkRelease,installYtk,type ApprovedRelease} from './install.ts';
import {publishMemoryRegistry} from './memory-registration.ts';
import {storageArgs,parseStorageReport} from './storage-contract.ts';
import {canonicalStorageParent} from './storage-path.ts';
import {checkVerifiedYtkReleaseMetadata} from './release-download.ts';

export const maintenanceActions=['check-updates','backup','list-backups','restore','update','rollback','migrate-copy','migrate-activate','activate-copy','rollback-data','detach','reattach','uninstall'] as const;
export type MaintenanceAction=typeof maintenanceActions[number];
export type MaintenanceResult={status:'blocked'|'rejected'|'checked'|'backed-up'|'restored-copy'|'listed'|'retired'|'updated'|'rolled-back'|'migrated-copy'|'activated'|'data-rolled-back'|'detached'|'reattached';reason?:string;files?:string[];destination?:string;version?:string;backup?:string;versions?:string[];receipt?:string};
type Ports={cwd:string;agentDir:string;signal:AbortSignal;interactive:boolean;
  approve:(description:string)=>Promise<boolean>;ask:(description:string)=>Promise<string>};
const blocked=(reason:string):MaintenanceResult=>({status:'blocked',reason});
const fail=()=>new Error('Mantenimiento YTK no confirmado; revisá archivos y registro antes de repetir.');
const check=(p:Ports)=>{if(p.signal.aborted)throw fail();};
function stat(path:string):Stats|undefined{try{return lstatSync(path);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw fail();}}
const identity=(a:Stats|undefined,b:Stats)=>!!a&&a.dev===b.dev&&a.ino===b.ino;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function regular(path:string){const s=stat(path);if(!s?.isFile()||s.nlink!==1||!s.size||realpathSync(path)!==path)throw fail();return s;}
function missing(path:string){for(const suffix of ['','-wal','-shm','-journal'])if(stat(path+suffix))throw fail();}
const safeName=/^(backup|restore|migrated)-[a-f0-9-]{36}\.sqlite$/;
function backupFolder(p:Ports){
  if(!isAbsolute(p.agentDir)||!directory(p.agentDir,true)||realpathSync(p.agentDir)!==p.agentDir)throw fail();
  const root=join(canonicalStorageParent(p.agentDir),'ytk-backups'),folder=join(root,memoryWorkspaceKey(p.cwd));
  return {root,folder};
}
function backupFiles(folder:string){
  if(!directory(folder,true))return [];
  const entries=readdirSync(folder,{withFileTypes:true});
  if(entries.length>512)throw fail();
  return entries.filter(e=>e.isFile()&&safeName.test(e.name)).map(e=>e.name).sort();
}
/** Snapshot is whole DB, not project-filtered. A restore creates a new
 * unregistered copy. Production pin intentionally absent until reviewed. */
async function snapshot(action:'backup'|'restore'|'list-backups',p:Ports,pin:StorageRelease,run:typeof runNativeStorage):Promise<MaintenanceResult>{
  requireMemoryEnabled(p.agentDir,p.cwd);
  const read=action==='backup'?readMemoryConfig:readMemoryRegistration;
  const config=read(p.cwd,p.agentDir);
  if(!config?.standalone)return blocked('Se requiere registro YTK standalone.');
  storageArgs(config,'doctor','reuse');
  assertTrustedStorageBinary(config.command,pin);
  const {root,folder}=backupFolder(p);
  if(!p.interactive)return blocked('Mantenimiento requiere terminal interactiva.');
  const before=readConfigSnapshot(p.agentDir,'memory.json');
  const dbId=action==='backup'?regular(config.database):undefined;
  const lock=acquireWorkspaceLock(config.cwd,p.agentDir,p.signal);
  try{
    const current=()=>{
      check(p);requireMemoryEnabled(p.agentDir,p.cwd);
      const now=readConfigSnapshot(p.agentDir,'memory.json');
      if(now.raw!==before.raw||now.dev!==before.dev||now.ino!==before.ino||
        JSON.stringify(read(p.cwd,p.agentDir))!==JSON.stringify(config)||(dbId&&!identity(regular(config.database),dbId)))throw fail();
      assertTrustedStorageBinary(config.command,pin);
    };
    current();
    if(action==='list-backups'){
      if(!await p.approve('Consultar nombres de snapshots locales del workspace. No verifica su integridad ni abre bases.'))return {status:'rejected'};
      current();
      if(!directory(root,true))return {status:'listed',files:[]};
      return {status:'listed',files:backupFiles(folder)};
    }
    let source=config.database;
    if(action==='restore'){
      if(!directory(root,true)||!directory(folder,true))return blocked('No hay carpeta de snapshots.');
      const files=backupFiles(folder).filter(n=>n.startsWith('backup-'));
      if(!files.length)return blocked('No hay snapshots de backup.');
      if(!await p.approve('Consultar nombres de backups para restaurar una copia nueva.'))return {status:'rejected'};
      current();
      const name=await p.ask('Elegí nombre exacto de backup: '+JSON.stringify(files));
      current();
      if(!files.includes(name))return {status:'rejected'};
      source=join(folder,name);
    }
    const sourceId=regular(source),target=join(folder,(action==='backup'?'backup-':'restore-')+randomUUID()+'.sqlite');
    const rootBefore=directory(root,true),folderBefore=rootBefore?directory(folder,true):undefined;
    if(!await p.approve('Crear snapshot SQLite completo (puede incluir datos de otros proyectos). No reemplaza ni registra ninguna base.\n'+
      JSON.stringify({operation:action,source,destination:target,project:config.project,area:config.area??null},null,2)))return {status:'rejected'};
    current();
    if(!identity(regular(source),sourceId))throw fail();
    const recheckDir=(path:string,before:Stats|undefined)=>{
      const now=directory(path,true);
      if(before?!identity(now,before):now!==undefined)throw fail();
      return directory(path,true,true)!;
    };
    const rootId=recheckDir(root,rootBefore),folderId=recheckDir(folder,folderBefore);
    const verify=()=>{current();if(!identity(directory(root,true),rootId)||!identity(directory(folder,true),folderId)||
      realpathSync(folder)!==folder||!identity(regular(source),sourceId))throw fail();};
    verify();missing(target);
    const args=['storage-backup','--project',config.project,'--database',source,'--to',target,
      ...(config.area?['--area',config.area]:[]),'--json','--confirm'];
    const raw=await run(config.command,config.cwd,args,p.signal);
    verify();
    parseSnapshotResult(raw,{...config,database:source},target,'storage-backup','backed-up');
    regular(target);
    for(const suffix of ['-wal','-shm','-journal'])if(stat(target+suffix))throw fail();
    return {status:action==='backup'?'backed-up':'restored-copy',destination:target};
  }finally{lock.release();}
}
function parseSnapshotResult(raw:string,selection:{project:string;database:string;area?:string},destination:string,operation:'storage-backup'|'storage-migrate-copy',status:'backed-up'|'migrated-copy'){
  if(Buffer.byteLength(raw)>16384)throw fail();
  const result:unknown=JSON.parse(raw);
  const expected={schema:1,operation,status,projectId:selection.project,database:selection.database,
    ...(selection.area?{area:selection.area}:{}),destination};
  if(!record(result)||Object.keys(result).length!==Object.keys(expected).length||
    !Object.entries(expected).every(([k,v])=>result[k]===v))throw fail();
}
function inside(path:string,root:string){
  const normalize=(v:string)=>process.platform==='win32'?v.toLowerCase():v;
  const rel=relative(normalize(root),normalize(path));
  return !rel||(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep));
}
/** All Gear registry entries, including suspended workspaces, protect a slot.
 * Invalid/unresolvable entries block rather than assuming absence of use. */
export function assertUnreferencedSlot(agentDir:string,slot:string){
  const before=readConfigSnapshot(agentDir,'memory.json');
  if(before.raw===null)return before;
  const value:unknown=JSON.parse(before.raw);
  if(!record(value)||Object.keys(value).length!==1||!record(value.workspaces))throw fail();
  for(const entry of Object.values(value.workspaces)){
    if(!record(entry)||entry.provider!=='ytk')throw fail();
    for(const key of ['command','database']){
      const path=entry[key];
      if(typeof path!=='string'||!isAbsolute(path)||inside(path,slot)||inside(realpathSync(path),slot))throw fail();
    }
  }
  return before;
}
/** Retire a verified managed slot by rename, not recursive removal. Never
 * touch external binaries or data. Other-host use cannot be inferred. */
async function retire(p:Ports,pin:StorageRelease):Promise<MaintenanceResult>{
  if(!p.interactive)return blocked('Retiro requiere terminal interactiva.');
  const catalog=ytkCatalog(process.platform,process.arch,pin.version),target=catalog.target;
  if(!target)return blocked('No hay slot compatible administrado aprobado.');
  if(!isAbsolute(p.agentDir))throw fail();
  const root=join(p.agentDir,'components'),component=join(root,'ytk-memory'),slot=join(component,pin.version);
  const paths=[p.agentDir,root,component,slot],ids=paths.map(path=>{const s=directory(path,true);if(!s||realpathSync(path)!==path)throw fail();return s;});
  const binary=join(slot,target.binary),receipt=join(slot,'installation.json');
  const validate=()=>{
    check(p);
    if(!paths.every((path,i)=>identity(directory(path,true),ids[i])))throw fail();
    const names=readdirSync(slot).sort();
    if(names.length!==2||!names.includes(target.binary)||!names.includes('installation.json'))throw fail();
    regular(receipt);
    assertTrustedStorageBinary(binary,pin);
    if(inspectYtkMaintenance(p,'present-unverified',pin.version).receipt!=='matches-untrusted-receipt')throw fail();
    return assertUnreferencedSlot(p.agentDir,slot);
  };
  const before=validate(),destination=join(component,'.retired-'+pin.version+'-'+randomUUID());
  if(!await p.approve('Retirar solamente el slot administrado '+JSON.stringify({slot,destination})+
    '. No se borran archivos. Confirmá que otros hosts/procesos no usan este binario; Gear solo comprueba su propio registro.'))return {status:'rejected'};
  const locks=[join(component,'.install-lock'),join(p.agentDir,'.memory-registry-lock')];
  const held:{path:string;id:Stats}[]=[];
  try{
    for(const path of locks){mkdirSync(path,{mode:0o700});held.push({path,id:lstatSync(path)});}
    const now=validate();
    if(now.raw!==before.raw||now.dev!==before.dev||now.ino!==before.ino||stat(destination)||
      !held.every(x=>identity(stat(x.path),x.id)))throw fail();
    renameSync(slot,destination);
    return {status:'retired',destination};
  }finally{
    for(const x of held.reverse())if(identity(stat(x.path),x.id))rmdirSync(x.path);
  }
}

// Cutover is intentionally conservative: require all writers stopped, no
// SQLite sidecars, and stable bytes. The bound prevents an unbounded sync read
// in the TUI. Locks coordinate Gear only, not arbitrary external hosts.
const maxCutoverBytes=256*1024*1024;
function noSidecars(path:string){for(const suffix of ['-wal','-shm','-journal'])if(stat(path+suffix))throw fail();}
function stableBytes(path:string){
  noSidecars(path);
  const before=regular(path);
  if(before.size>maxCutoverBytes)throw new Error('Base superior al límite de verificación de cutover (256 MiB); usar procedimiento manual.');
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const sameFile=(s:Stats)=>identity(s,before)&&s.size===before.size&&s.mtimeMs===before.mtimeMs&&s.ctimeMs===before.ctimeMs&&s.nlink===1;
    if(!sameFile(fstatSync(fd)))throw fail();
    const hash=createHash('sha256'),buffer=Buffer.alloc(65536);let total=0;
    while(total<before.size){const n=readSync(fd,buffer,0,Math.min(buffer.length,before.size-total),null);if(!n)throw fail();hash.update(buffer.subarray(0,n));total+=n;}
    if(!sameFile(fstatSync(fd))||!sameFile(regular(path)))throw fail();
    noSidecars(path);
    return JSON.stringify([before.dev,before.ino,before.size,before.mtimeMs,before.ctimeMs,hash.digest('hex')]);
  }finally{closeSync(fd);}
}
function currentStamp(path:string){
  if(!stat(path)){missing(path);return null;}
  return stableBytes(path);
}
function registryRaw(entries:Record<string,unknown>){
  const raw=JSON.stringify({workspaces:entries},null,2)+'\n';
  if(Buffer.byteLength(raw)>256*1024)throw fail();return raw;
}
function registryEntries(raw:string|null):Record<string,unknown>{
  const parsed:unknown=JSON.parse(raw??'{"workspaces":{}}');
  if(!record(parsed)||Object.keys(parsed).length!==1||!record(parsed.workspaces))throw fail();
  return parsed.workspaces;
}
function validatedEntry(value:unknown){
  if(!record(value)||Object.keys(value).some(k=>!['provider','command','database','project','area','standalone'].includes(k))||
    value.provider!=='ytk'||typeof value.command!=='string'||!isAbsolute(value.command)||typeof value.database!=='string'||
    typeof value.project!=='string'||(value.area!==undefined&&typeof value.area!=='string')||
    (value.standalone!==undefined&&value.standalone!==true))throw fail();
  const entry={provider:'ytk' as const,command:value.command,database:value.database,project:value.project,
    ...(typeof value.area==='string'?{area:value.area}:{}),...(value.standalone===true?{standalone:true as const}:{})};
  storageArgs(entry,'doctor','reuse');return entry;
}
function pathKey(path:string){const canonical=resolve(path);return process.platform==='win32'?canonical.toLowerCase():canonical;}
/** A registry cutover cannot silently fork a database shared with any other
 * Gear workspace, even suspended. Unknown/malformed entries fail closed. */
function assertExclusiveDb(entries:Record<string,unknown>,cwd:string,...paths:string[]){
  const keys=new Set(paths.map(pathKey));
  for(const [workspace,value] of Object.entries(entries)){
    const e=validatedEntry(value);
    if(workspace===cwd)continue;
    if(keys.has(pathKey(e.database)))throw new Error('Base compartida con otro workspace; coordinar cutover manual.');
    if(keys.has(pathKey(realpathSync(e.database))))throw new Error('Base compartida con otro workspace; coordinar cutover manual.');
    const other=regular(realpathSync(e.database));
    for(const path of paths){const s=stat(path);if(s&&identity(other,s))throw new Error('Base compartida con otro workspace; coordinar cutover manual.');}
  }
}
function journal(p:Ports,entry:unknown,next:unknown,operation:string,verify:()=>void,details:Record<string,unknown>={}){
  const root=join(p.agentDir,'ytk-maintenance-history');
  verify();
  const rootId=directory(root,true,true)!;
  if(realpathSync(root)!==root)throw fail();
  const path=join(root,operation+'-'+randomUUID()+'.json');
  const raw=JSON.stringify({schema:1,operation,workspace:realpathSync(p.cwd),createdAt:new Date().toISOString(),before:entry,after:next,...details},null,2)+'\n';
  if(Buffer.byteLength(raw)>32768)throw fail();
  verify();
  if(!identity(directory(root,true),rootId))throw fail();
  const fd=openSync(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);
  try{writeFileSync(fd,raw,'utf8');fsyncSync(fd);}finally{closeSync(fd);}
  verify();if(!identity(directory(root,true),rootId))throw fail();
  // Intent only; after crash compare against actual memory.json. Never replay.
  return path;
}
async function detach(p:Ports):Promise<MaintenanceResult>{
  if(!p.interactive)return blocked('Desvinculación requiere terminal interactiva.');
  check(p);
  if(!directory(p.agentDir,true)||realpathSync(p.agentDir)!==p.agentDir)throw fail();
  const cwd=realpathSync(p.cwd),before=readConfigSnapshot(p.agentDir,'memory.json'),entries=registryEntries(before.raw);
  if(!Object.hasOwn(entries,cwd))return blocked('No hay registro YTK para este workspace.');
  const entry=validatedEntry(entries[cwd]);
  const lock=acquireWorkspaceLock(cwd,p.agentDir,p.signal);
  try{
    const verify=()=>{check(p);const now=readConfigSnapshot(p.agentDir,'memory.json');
      if(realpathSync(p.cwd)!==cwd||now.raw!==before.raw||now.dev!==before.dev||now.ino!==before.ino)throw fail();};
    verify();
    if(!await p.approve('Desvincular SOLO este workspace, incluso si memoria está suspendida. No ejecuta YTK ni borra archivos; se conserva un registro de intención con la selección previa para volver a vincular manualmente. Confirmá que no hay otro proceso de este workspace usando el registro.\n'+JSON.stringify({workspace:cwd,entry},null,2)))return {status:'rejected'};
    verify();
    const next={...entries};delete next[cwd];
    const receipt=journal(p,entry,null,'detach',verify);
    publishMemoryRegistry(p.agentDir,before,registryRaw(next),verify);
    return {status:'detached',receipt};
  }finally{lock.release();}
}


/** A detached intent is only a local selection hint, never authority to run a
 * binary. Reattach validates the exact workspace, pin, database and doctor. */
function readDetachReceipt(path:string,cwd:string){
  const before=regular(path);
  if(before.size>32768)throw fail();
  const stamp=stableBytes(path),fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  let parsed:unknown;
  try{
    const opened=fstatSync(fd);
    if(!identity(opened,before)||opened.size!==before.size||!opened.isFile()||opened.nlink!==1)throw fail();
    const buffer=Buffer.alloc(opened.size);let used=0;
    while(used<buffer.length){const n=readSync(fd,buffer,used,buffer.length-used,null);if(!n)throw fail();used+=n;}
    parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
  }finally{closeSync(fd);}
  if(stableBytes(path)!==stamp||!record(parsed)||Object.keys(parsed).sort().join(',')!=='after,before,createdAt,operation,schema,workspace'||
    parsed.schema!==1||parsed.operation!=='detach'||parsed.workspace!==cwd||parsed.after!==null||typeof parsed.createdAt!=='string')throw fail();
  return {entry:validatedEntry(parsed.before),stamp};
}
async function reattach(p:Ports,pins:readonly StorageRelease[],run:typeof runNativeStorage,
  releaseFor:(version:string)=>ApprovedRelease|undefined,install:Installer):Promise<MaintenanceResult>{
  if(!pins.length)return blocked('Falta release YTK firmado aprobado para volver a vincular.');
  if(!p.interactive)return blocked('Revinculación requiere terminal interactiva.');
  requireMemoryEnabled(p.agentDir,p.cwd);
  const cwd=realpathSync(p.cwd),before=readConfigSnapshot(p.agentDir,'memory.json'),entries=registryEntries(before.raw);
  if(Object.hasOwn(entries,cwd))return blocked('Ya existe un registro; no se reemplaza.');
  if(!directory(p.agentDir,true)||realpathSync(p.agentDir)!==p.agentDir)throw fail();
  const root=join(p.agentDir,'ytk-maintenance-history'),rootId=directory(root,true);
  if(!rootId)return blocked('No hay intenciones de desvinculación.');
  const lock=acquireWorkspaceLock(cwd,p.agentDir,p.signal);
  try{
    const current=()=>{check(p);requireMemoryEnabled(p.agentDir,p.cwd);const now=readConfigSnapshot(p.agentDir,'memory.json');
      if(realpathSync(p.cwd)!==cwd||now.raw!==before.raw||now.dev!==before.dev||now.ino!==before.ino||
        !identity(directory(root,true),rootId)||realpathSync(root)!==root)throw fail();};
    current();
    if(!await p.approve('Consultar intenciones locales de desvinculación de este workspace. No se inicia YTK.'))return {status:'rejected'};
    current();
    const files=readdirSync(root,{withFileTypes:true});
    if(files.length>512)throw fail();
    const candidates=files.filter(f=>f.isFile()&&/^detach-[a-f0-9-]{36}\.json$/.test(f.name)).map(f=>f.name).sort();
    const choices=candidates.filter(name=>{try{readDetachReceipt(join(root,name),cwd);return true;}catch{return false;}});
    if(!choices.length)return blocked('No hay una intención válida de este workspace.');
    const name=await p.ask('Elegí una intención de desvinculación: '+JSON.stringify(choices));
    current();if(!choices.includes(name))return {status:'rejected'};
    const source=join(root,name),{entry,stamp}=readDetachReceipt(source,cwd);
    if(!entry.standalone)return blocked('Registro anterior no standalone; usá configuración guiada.');
    const db=regular(entry.database);
    if(!stat(entry.command)){
      const candidate=pins.find(pin=>entry.command===managedCommand(p.agentDir,pin));
      if(!candidate)return blocked('Binario externo ausente o versión anterior no aprobada; reinstalá manualmente.');
      const approval=releaseFor(candidate.version);
      if(!approval||approval.version!==candidate.version)return blocked('Falta distribución firmada aprobada de la versión archivada.');
      current();if(stableBytes(source)!==stamp)throw fail();
      const restored=await install(p,{...approval,binarySha256:candidate.binarySha256});
      current();if(stableBytes(source)!==stamp||!identity(regular(entry.database),db))throw fail();
      if(restored.status!=='installed')return {status:restored.status==='rejected'?'rejected':'blocked',reason:'No se reinstaló el binario archivado.'};
      trustedManaged(p.agentDir,candidate);
    }
    const pin=trustedStorageRelease(entry.command,pins);
    const verify=()=>{current();if(stableBytes(source)!==stamp||!identity(regular(entry.database),db))throw fail();assertTrustedStorageBinary(entry.command,pin);};
    verify();
    if(!await p.approve('Verificar base y binario existentes y volver a vincular SOLO el registro archivado. No se recrea una base ausente, no se cambia política ni se inicia MCP.\n'+JSON.stringify({workspace:cwd,entry,version:pin.version},null,2)))return {status:'rejected'};
    verify();
    const report=await run(entry.command,cwd,storageArgs(entry,'doctor','reuse'),p.signal);
    verify();parseStorageReport(report,entry,'doctor','reuse');
    const receipt=journal(p,null,entry,'reattach',verify,{source});
    publishMemoryRegistry(p.agentDir,before,registryRaw({...entries,[cwd]:entry}),verify);
    return {status:'reattached',version:pin.version,receipt};
  }finally{lock.release();}
}

const versionOrder=(a:string,b:string)=>{
  const av=a.split('.').map(Number),bv=b.split('.').map(Number);
  return av[0]-bv[0]||av[1]-bv[1]||av[2]-bv[2];
};
function compatiblePins(pins:readonly StorageRelease[]){
  const result=pins.filter(p=>p.platform===process.platform&&p.arch===process.arch);
  if(result.some(p=>!/^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$/.test(p.version)||! /^[a-f0-9]{64}$/.test(p.binarySha256))||
    new Set(result.map(p=>p.version)).size!==result.length||result.some(p=>p.migrationFrom!==undefined&&(!Array.isArray(p.migrationFrom)||
      p.migrationFrom.some(v=>!result.some(q=>q.version===v)||versionOrder(v,p.version)>=0))))throw fail();
  return result.sort((a,b)=>versionOrder(a.version,b.version));
}
function managedCommand(agentDir:string,pin:StorageRelease){
  const target=ytkCatalog(process.platform,process.arch,pin.version).target;
  if(!target)throw fail();
  return join(agentDir,'components','ytk-memory',pin.version,target.binary);
}
function trustedManaged(agentDir:string,pin:StorageRelease){
  const command=managedCommand(agentDir,pin);
  assertTrustedStorageBinary(command,pin);
  if(inspectYtkMaintenance({agentDir},'present-unverified',pin.version).receipt!=='matches-untrusted-receipt')throw fail();
  return command;
}
type Installer=(p:Ports,approval:ApprovedRelease)=>ReturnType<typeof installYtk>;
/** Switch only between independently reviewed managed versions that can open the
 * same schema without migration. A backup and both read-only doctor checks are
 * mandatory. Never overwrite a DB or change other registry entries. */
async function transition(action:'update'|'rollback'|'migrate-copy'|'migrate-activate',p:Ports,pins:readonly StorageRelease[],run:typeof runNativeStorage,
  releaseFor:(version:string)=>ApprovedRelease|undefined,install:Installer):Promise<MaintenanceResult>{
  if(pins.length<2)return blocked('Faltan versiones YTK firmadas y compatibles aprobadas para la transición.');
  if(!p.interactive)return blocked('Transición requiere terminal interactiva.');
  requireMemoryEnabled(p.agentDir,p.cwd);
  const config=readMemoryConfig(p.cwd,p.agentDir);
  if(!config?.standalone)return blocked('Se requiere registro standalone administrado.');
  const prior=trustedStorageRelease(config.command,pins);
  if(config.command!==trustedManaged(p.agentDir,prior))return blocked('No se actualiza una instalación externa.');
  const targets=pins.filter(pin=>action==='rollback'?versionOrder(pin.version,prior.version)<0:
    versionOrder(pin.version,prior.version)>0&&((action!=='migrate-copy'&&action!=='migrate-activate')||pin.migrationFrom?.includes(prior.version)));
  if(!targets.length)return blocked('No hay una versión aprobada en la dirección solicitada.');
  const before=readConfigSnapshot(p.agentDir,'memory.json'),db=regular(config.database);
  const entries=registryEntries(before.raw),entry=validatedEntry(entries[config.cwd]);
  let cutoverStamp:string|undefined;
  const current=()=>{
    check(p);requireMemoryEnabled(p.agentDir,p.cwd);
    const now=readConfigSnapshot(p.agentDir,'memory.json');
    if(now.raw!==before.raw||now.dev!==before.dev||now.ino!==before.ino||
      JSON.stringify(readMemoryConfig(p.cwd,p.agentDir))!==JSON.stringify(config)||
      !identity(regular(config.database),db))throw fail();
    trustedManaged(p.agentDir,prior);
    if(cutoverStamp!==undefined){assertExclusiveDb(entries,config.cwd,config.database);if(stableBytes(config.database)!==cutoverStamp)throw new Error('La base original cambió: cancelá y generá una migración nueva.');}
  };
  current();
  const version=await p.ask('Elegí versión aprobada para '+action+' desde '+prior.version+': '+JSON.stringify(targets.map(x=>x.version)));
  current();
  const target=targets.find(x=>x.version===version);
  if(!target)return {status:'rejected'};
  const command=managedCommand(p.agentDir,target);
  if(!stat(command)){
    const approval=releaseFor(target.version);
    if(!approval||approval.version!==target.version)return blocked('No hay distribución firmada aprobada para instalar la versión elegida.');
    // Separate download/extraction/publication gate. Never overwrite occupied slots.
    const installed=await install(p,{...approval,binarySha256:target.binarySha256});
    current();
    if(installed.status!=='installed')return {status:installed.status==='rejected'?'rejected':'blocked',
      reason:'No se instaló el destino; registro y DB sin cambios.'};
  }
  trustedManaged(p.agentDir,target);
  if(action==='migrate-activate'){
    assertExclusiveDb(entries,config.cwd,config.database);
    if(!await p.approve('Cutover desde estado actual: cerrá todos los agentes y escritores externos que usan esta DB, incluidos otros hosts. No continúes si no podés garantizarlo. Se verifican bytes y ausencia de sidecars; cualquier cambio obliga a repetir desde un backup nuevo.'))return {status:'rejected'};
    current();cutoverStamp=stableBytes(config.database);current();
  }
  // Backup runs under its own workspace lock and explicit full-DB consent.
  // It is a point-in-time snapshot, not a freeze of other processes.
  const backup=await snapshot('backup',p,prior,run);
  if(backup.status!=='backed-up'||!backup.destination)return backup;
  current();
  const backupId=regular(backup.destination),backupStamp=action==='migrate-activate'?stableBytes(backup.destination):undefined;
  const lock=acquireWorkspaceLock(config.cwd,p.agentDir,p.signal);
  try{
    const verify=()=>{current();trustedManaged(p.agentDir,target);const observed=regular(backup.destination!);
      if(!identity(observed,backupId)||observed.size!==backupId.size||observed.mtimeMs!==backupId.mtimeMs||observed.ctimeMs!==backupId.ctimeMs||
        (backupStamp!==undefined&&stableBytes(backup.destination!)!==backupStamp))throw fail();};
    verify();
    const selection={project:config.project,database:config.database,...(config.area?{area:config.area}:{})};
    if(action==='migrate-copy'||action==='migrate-activate'){
      const {root,folder}=backupFolder(p);
      const rootId=directory(root,true),folderId=directory(folder,true);
      if(!rootId||!folderId||realpathSync(folder)!==folder)throw fail();
      const source=backup.destination,targetPath=join(folder,(action==='migrate-activate'?'active-':'migrated-')+randomUUID()+'.sqlite');
      const recheck=()=>{verify();if(!identity(directory(root,true),rootId)||!identity(directory(folder,true),folderId)||realpathSync(folder)!==folder)throw fail();};
      if(!await p.approve('Migrar únicamente una copia del snapshot completo. No cambia la base activa ni el registro; las escrituras posteriores al backup quedan en el original.\\n'+
        JSON.stringify({from:prior.version,to:target.version,source,destination:targetPath,project:config.project,area:config.area??null})))return {status:'rejected'};
      recheck();missing(targetPath);
      const args=['storage-migrate-copy','--project',config.project,'--database',source,'--to',targetPath,
        ...(config.area?['--area',config.area]:[]),'--json','--confirm'];
      const result=await run(command,config.cwd,args,p.signal);
      recheck();parseSnapshotResult(result,{...selection,database:source},targetPath,'storage-migrate-copy','migrated-copy');
      const migrated=regular(targetPath);
      for(const suffix of ['-wal','-shm','-journal'])if(stat(targetPath+suffix))throw fail();
      const migratedSelection={...selection,database:targetPath};
      const doctor=await run(command,config.cwd,storageArgs(migratedSelection,'doctor','reuse'),p.signal);
      recheck();if(!identity(regular(targetPath),migrated))throw fail();
      parseStorageReport(doctor,migratedSelection,'doctor','reuse');
      if(action==='migrate-copy')return {status:'migrated-copy',destination:targetPath,version:target.version,backup:source};
      const candidateStamp=stableBytes(targetPath);
      const assertCutover=()=>{recheck();if(stableBytes(targetPath)!==candidateStamp)throw fail();assertExclusiveDb(entries,config.cwd,config.database,targetPath);};
      const next={...entry,command,database:targetPath};
      if(!await p.approve('Activar la copia migrada recién creada desde la base actual. Conserva original y backup; no inicia MCP. Si la base original cambió se bloquea. Confirmá que todos los escritores externos siguen detenidos.\n'+
        JSON.stringify({before:entry,after:next,backup:source},null,2)))return {status:'rejected'};
      assertCutover();
      const receipt=journal(p,entry,next,action,assertCutover,{backup:source});
      publishMemoryRegistry(p.agentDir,before,registryRaw({...entries,[config.cwd]:next}),assertCutover);
      return {status:'activated',destination:targetPath,version:target.version,backup:source,receipt};
    }
    if(!await p.approve('Comprobar esquema sin migración con ambos binarios aprobados. Si uno no acepta el esquema actual se cancela.\n'+
      JSON.stringify({from:prior.version,to:target.version,source:config.database,backup:backup.destination})))return {status:'rejected'};
    for(const binary of [config.command,command]){
      verify();
      const raw=await run(binary,config.cwd,storageArgs(selection,'doctor','reuse'),p.signal);
      verify();parseStorageReport(raw,selection,'doctor','reuse');
    }
    const registry:unknown=JSON.parse(before.raw??'null');
    if(!record(registry)||Object.keys(registry).length!==1||!record(registry.workspaces))throw fail();
    const registered=registry.workspaces[config.cwd];
    if(!record(registered)||registered.standalone!==true||registered.command!==config.command||registered.database!==config.database)throw fail();
    const next={...registered,command},raw=JSON.stringify({workspaces:{...registry.workspaces,[config.cwd]:next}},null,2)+'\n';
    if(Buffer.byteLength(raw)>256*1024)throw fail();
    if(!await p.approve('Cambiar únicamente el binario del registro del workspace actual. Se conserva DB, scope, versión anterior y snapshot; no inicia MCP.\n'+
      JSON.stringify({workspace:config.cwd,before:registered,after:next,backup:backup.destination},null,2)))return {status:'rejected'};
    verify();
    publishMemoryRegistry(p.agentDir,before,raw,verify);
    return {status:action==='update'?'updated':'rolled-back',version:target.version,backup:backup.destination};
  }finally{lock.release();}
}

/** Activate a historical copy only by cloning it into a new active file.
 * There is no automatic merge: later writes remain in the old DB and safety
 * snapshot. Explicit rollback is a point-in-time fork, not deletion. */
async function activateHistory(action:'activate-copy'|'rollback-data',p:Ports,pins:readonly StorageRelease[],
  run:typeof runNativeStorage,releaseFor:(version:string)=>ApprovedRelease|undefined,install:Installer):Promise<MaintenanceResult>{
  if(!pins.length)return blocked('Falta release YTK firmado aprobado.');
  if(!p.interactive)return blocked('Activación requiere terminal interactiva.');
  requireMemoryEnabled(p.agentDir,p.cwd);
  const config=readMemoryRegistration(p.cwd,p.agentDir);
  if(!config?.standalone)return blocked('Se requiere registro standalone; no se crea uno implícitamente.');
  const prior=trustedStorageRelease(config.command,pins);
  if(config.command!==trustedManaged(p.agentDir,prior))return blocked('Se requiere instalación administrada.');
  const before=readConfigSnapshot(p.agentDir,'memory.json'),entries=registryEntries(before.raw),entry=validatedEntry(entries[config.cwd]);
  const {root,folder}=backupFolder(p),rootId=directory(root,true),folderId=rootId?directory(folder,true):undefined;
  if(!rootId||!folderId)return blocked('No hay copias de mantenimiento.');
  if(realpathSync(folder)!==folder)throw fail();
  const verify=()=>{
    check(p);requireMemoryEnabled(p.agentDir,p.cwd);
    const now=readConfigSnapshot(p.agentDir,'memory.json');
    if(now.raw!==before.raw||now.dev!==before.dev||now.ino!==before.ino||
      JSON.stringify(readMemoryRegistration(p.cwd,p.agentDir))!==JSON.stringify(config)||
      !identity(directory(root,true),rootId)||!identity(directory(folder,true),folderId)||realpathSync(folder)!==folder)throw fail();
    trustedManaged(p.agentDir,prior);
    assertExclusiveDb(entries,config.cwd,config.database);
  };
  verify();
  if(!await p.approve('Consultar nombres de copias locales del workspace para una recuperación explícita.'))return {status:'rejected'};
  verify();
  const choices=backupFiles(folder).filter(name=>action==='rollback-data'?name.startsWith('backup-'):name.startsWith('restore-')||name.startsWith('migrated-'));
  if(!choices.length)return blocked('No hay copias del tipo solicitado.');
  const name=await p.ask('Elegí el nombre exacto del snapshot histórico: '+JSON.stringify(choices));
  verify();if(!choices.includes(name))return {status:'rejected'};
  const source=join(folder,name);
  if(pathKey(source)===pathKey(config.database))throw fail();
  assertExclusiveDb(entries,config.cwd,source);
  const sourceStamp=stableBytes(source);
  const targets=pins.filter(pin=>action!=='rollback-data'||versionOrder(pin.version,prior.version)<=0);
  const version=await p.ask('Elegí binario aprobado que pueda abrir esta copia SIN migraciones: '+JSON.stringify(targets.map(pin=>pin.version)));
  verify();if(stableBytes(source)!==sourceStamp)throw fail();
  const target=targets.find(pin=>pin.version===version);if(!target)return {status:'rejected'};
  const command=managedCommand(p.agentDir,target);
  if(!stat(command)){
    const approval=releaseFor(version);
    if(!approval||approval.version!==version)return blocked('No hay distribución firmada aprobada para el destino.');
    const result=await install(p,{...approval,binarySha256:target.binarySha256});
    verify();
    if(result.status!=='installed')return {status:result.status==='rejected'?'rejected':'blocked',reason:'No se instaló el destino.'};
  }
  trustedManaged(p.agentDir,target);
  if(!await p.approve('Detené todos los agentes y escritores externos antes de recuperar. La copia elegida puede ser histórica o contener datos de otros proyectos; verificá manualmente su procedencia y alcance. Las escrituras posteriores no se fusionan; se conserva la base actual y un backup de seguridad si existe. La copia seleccionada tampoco se modifica.'))return {status:'rejected'};
  verify();
  const stamp=currentStamp(config.database);
  const assertStable=()=>{
    verify();trustedManaged(p.agentDir,target);assertExclusiveDb(entries,config.cwd,source);
    if(stableBytes(source)!==sourceStamp||currentStamp(config.database)!==stamp)throw new Error('Cambió una base durante la recuperación; no activar. Revisá y repetí con escritores detenidos.');
  };
  assertStable();
  let safety:string|undefined,safetyStamp:string|undefined;
  if(stamp!==null){
    const result=await snapshot('backup',p,prior,run);
    if(result.status!=='backed-up'||!result.destination)return result;
    safety=result.destination;safetyStamp=stableBytes(safety);
  }
  assertStable();
  const lock=acquireWorkspaceLock(config.cwd,p.agentDir,p.signal);
  try{
    const assertReady=()=>{assertStable();if(safety&&stableBytes(safety)!==safetyStamp)throw fail();};
    assertReady();
    const destination=join(folder,'active-'+randomUUID()+'.sqlite');
    if(!await p.approve('Crear una base nueva desde la copia histórica seleccionada. No se sobrescribe ningún archivo.\n'+JSON.stringify({source,destination,version,project:config.project,area:config.area??null})))return {status:'rejected'};
    assertReady();missing(destination);
    const selection={project:config.project,database:source,...(config.area?{area:config.area}:{})};
    const raw=await run(command,config.cwd,['storage-backup','--project',config.project,'--database',source,'--to',destination,
      ...(config.area?['--area',config.area]:[]),'--json','--confirm'],p.signal);
    assertReady();parseSnapshotResult(raw,selection,destination,'storage-backup','backed-up');
    const candidate=stableBytes(destination);
    const verifyCandidate=()=>{assertReady();if(stableBytes(destination)!==candidate)throw fail();assertExclusiveDb(entries,config.cwd,source,destination,config.database);};
    verifyCandidate();
    const migrated={...selection,database:destination};
    const report=await run(command,config.cwd,storageArgs(migrated,'doctor','reuse'),p.signal);
    verifyCandidate();parseStorageReport(report,migrated,'doctor','reuse');
    const next={...entry,command,database:destination};
    if(!await p.approve('ACTIVAR COPIA HISTÓRICA: aceptás que los cambios posteriores no estarán en la nueva base activa. No se pierden archivos: la base anterior, su backup si existe y la copia histórica se conservan. Si falta la base anterior, no hay backup actual posible. No inicia MCP.\n'+
      JSON.stringify({before:entry,after:next,source,backup:safety??null},null,2)))return {status:'rejected'};
    verifyCandidate();
    const receipt=journal(p,entry,next,action,verifyCandidate,{source,backup:safety??null});
    publishMemoryRegistry(p.agentDir,before,registryRaw({...entries,[config.cwd]:next}),verifyCandidate);
    return {status:action==='rollback-data'?'data-rolled-back':'activated',destination,version,backup:safety,receipt};
  }finally{lock.release();}
}

export async function maintainYtk(action:MaintenanceAction,p:Ports,pin:StorageRelease|undefined=approvedStorageRelease(),run=runNativeStorage,
  releases:readonly StorageRelease[]=approvedStorageReleases(),releaseFor=approvedYtkRelease,install:Installer=installYtk,checkMetadata=checkVerifiedYtkReleaseMetadata):Promise<MaintenanceResult>{
  check(p);
  const pins=compatiblePins(releases);
  if(action==='check-updates'){
    const versions=pins.map(x=>x.version),target=pins.at(-1),approval=target?releaseFor(target.version):undefined;
    if(!target||!approval||approval.version!==target.version||!p.interactive)
      return {status:'checked',versions,reason:pins.length?'Catálogo local; sin comprobación remota autorizada.':'Catálogo local '+ytkCatalog().version+'; no hay destino aprobado.'};
    if(!await p.approve('Consultar exclusivamente los cuatro archivos de metadata firmada de YTK '+target.version+' en GitHub. No descarga archivo ejecutable, no instala ni activa.'))return {status:'rejected',versions};
    check(p);
    const report=await checkMetadata({trust:approval.trust,platform:target.platform,arch:target.arch,version:target.version,signal:p.signal});
    check(p);
    if(report.version!==target.version||report.verification!=='signature-valid'||report.publicKeySha256!==approval.trust.publicKeySha256)throw fail();
    return {status:'checked',versions,version:target.version,reason:'Metadata firmada verificada de '+target.version+'; archivo ejecutable no consultado ni instalado. No se descubren versiones no aprobadas.'};
  }
  if(action==='detach')return detach(p);
  if(action==='reattach')return reattach(p,pins,run,releaseFor,install);
  if(action==='update'||action==='rollback'||action==='migrate-copy'||action==='migrate-activate')return transition(action,p,pins,run,releaseFor,install);
  if(action==='activate-copy'||action==='rollback-data')return activateHistory(action,p,pins,run,releaseFor,install);
  if(!pin||pin.platform!==process.platform||pin.arch!==process.arch)return blocked('Falta release firmado aprobado con contrato de mantenimiento.');
  if(action==='uninstall'){
    if(pins.length>1){
      if(!p.interactive)return blocked('Retiro requiere terminal interactiva.');
      const version=await p.ask('Elegí versión administrada para retirar: '+JSON.stringify(pins.map(x=>x.version)));
      check(p);
      const selected=pins.find(x=>x.version===version);if(!selected)return {status:'rejected'};
      return retire(p,selected);
    }
    return retire(p,pin);
  }
  if(pins.length){
    requireMemoryEnabled(p.agentDir,p.cwd);
    const config=(action==='backup'?readMemoryConfig:readMemoryRegistration)(p.cwd,p.agentDir);
    if(!config?.standalone)return blocked('Se requiere registro YTK standalone.');
    pin=trustedStorageRelease(config.command,pins);
  }
  return snapshot(action,p,pin,run);
}
