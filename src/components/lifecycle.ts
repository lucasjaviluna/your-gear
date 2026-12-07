import {randomUUID} from 'node:crypto';
import {lstatSync,mkdirSync,realpathSync,readdirSync,renameSync,rmdirSync,type Stats} from 'node:fs';
import {isAbsolute,join,relative,sep} from 'node:path';
import {directory,readConfigSnapshot} from '../configuration/file.ts';
import {requireMemoryEnabled,memoryWorkspaceKey} from '../connectors/policy.ts';
import {readMemoryConfig} from '../memory/config.ts';
import {acquireWorkspaceLock} from '../reliability/workspace-lock.ts';
import {approvedStorageRelease,approvedStorageReleases,trustedStorageRelease,assertTrustedStorageBinary,runNativeStorage,type StorageRelease} from './storage-native.ts';
import {ytkCatalog} from './catalog.ts';
import {inspectYtkMaintenance} from './maintenance.ts';
import {approvedYtkRelease,installYtk,type ApprovedRelease} from './install.ts';
import {publishMemoryRegistry} from './memory-registration.ts';
import {storageArgs,parseStorageReport} from './storage-contract.ts';

export const maintenanceActions=['check-updates','backup','list-backups','restore','update','rollback','uninstall'] as const;
export type MaintenanceAction=typeof maintenanceActions[number];
export type MaintenanceResult={status:'blocked'|'rejected'|'checked'|'backed-up'|'restored-copy'|'listed'|'retired'|'updated'|'rolled-back';reason?:string;files?:string[];destination?:string;version?:string;backup?:string;versions?:string[]};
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
const safeName=/^(backup|restore)-[a-f0-9-]{36}\.sqlite$/;
function backupFolder(p:Ports){
  if(!isAbsolute(p.agentDir)||!directory(p.agentDir,true)||realpathSync(p.agentDir)!==p.agentDir)throw fail();
  const root=join(p.agentDir,'ytk-backups'),folder=join(root,memoryWorkspaceKey(p.cwd));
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
  const config=readMemoryConfig(p.cwd,p.agentDir);
  if(!config?.standalone)return blocked('Se requiere registro YTK standalone.');
  assertTrustedStorageBinary(config.command,pin);
  const {root,folder}=backupFolder(p);
  if(!p.interactive)return blocked('Mantenimiento requiere terminal interactiva.');
  const before=readConfigSnapshot(p.agentDir,'memory.json');
  const dbId=regular(config.database);
  const lock=acquireWorkspaceLock(config.cwd,p.agentDir,p.signal);
  try{
    const current=()=>{
      check(p);requireMemoryEnabled(p.agentDir,p.cwd);
      const now=readConfigSnapshot(p.agentDir,'memory.json');
      if(now.raw!==before.raw||now.dev!==before.dev||now.ino!==before.ino||
        JSON.stringify(readMemoryConfig(p.cwd,p.agentDir))!==JSON.stringify(config)||!identity(regular(config.database),dbId))throw fail();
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
    if(Buffer.byteLength(raw)>16384)throw fail();
    const result:unknown=JSON.parse(raw);
    const expected={schema:1,operation:'storage-backup',status:'backed-up',projectId:config.project,database:source,
      ...(config.area?{area:config.area}:{}),destination:target};
    if(!record(result)||Object.keys(result).length!==Object.keys(expected).length||
      !Object.entries(expected).every(([k,v])=>result[k]===v))throw fail();
    regular(target);
    for(const suffix of ['-wal','-shm','-journal'])if(stat(target+suffix))throw fail();
    return {status:action==='backup'?'backed-up':'restored-copy',destination:target};
  }finally{lock.release();}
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
export async function maintainYtk(action:MaintenanceAction,p:Ports,pin:StorageRelease|undefined=approvedStorageRelease(),run=runNativeStorage):Promise<MaintenanceResult>{
  check(p);
  // No release/network discovery from untrusted metadata or latest.
  if(action==='check-updates')return {status:'checked',reason:'Catálogo local '+ytkCatalog().version+'; actualizaciones remotas no consultadas; no hay destino aprobado.'};
  if(action==='update'||action==='rollback')return blocked('Faltan catálogo multiversión, pins aprobados y compatibilidad de esquema/migración. No se cambia binario, registro ni DB.');
  if(!pin||pin.platform!==process.platform||pin.arch!==process.arch)return blocked('Falta release firmado aprobado con contrato de mantenimiento.');
  if(action==='uninstall')return retire(p,pin);
  return snapshot(action,p,pin,run);
}
