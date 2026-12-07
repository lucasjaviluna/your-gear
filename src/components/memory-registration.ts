import {createHash,randomUUID} from 'node:crypto';
import {closeSync,constants,fsyncSync,linkSync,lstatSync,mkdirSync,openSync,realpathSync,renameSync,rmdirSync,unlinkSync,writeFileSync,type Stats} from 'node:fs';
import {basename,dirname,isAbsolute,join} from 'node:path';
import {directory,readConfigSnapshot,type Snapshot} from '../configuration/file.ts';
import {readMemoryConfig} from '../memory/config.ts';
import {probeCapability} from '../connectors/probe.ts';
import {requireMemoryEnabled} from '../connectors/policy.ts';
import {acquireWorkspaceLock} from '../reliability/workspace-lock.ts';
import {initializeStorage,storageArgs,type StorageIntent,type StorageSelection} from './storage-contract.ts';
import {canonicalStorageParent} from './storage-path.ts';
import {approvedStorageRelease,approvedStorageReleases,trustedStorageRelease,assertTrustedStorageBinary,runNativeStorage,type StorageRelease} from './storage-native.ts';

type Entry={provider:'ytk';command:string;project:string;database:string;area?:string;standalone?:true};
type Registry={workspaces:Record<string,unknown>};
type Ports={cwd:string;agentDir:string;interactive:boolean;signal:AbortSignal;
  ask:(description:string)=>Promise<string>;approve:(description:string)=>Promise<boolean>};
type NativeRun=typeof runNativeStorage;
const failure=()=>new Error('Registro YTK inválido, ocupado o modificado. Revisá configuración/base antes de reintentar.');
const check=(signal:AbortSignal)=>{if(signal.aborted)throw failure();};
const same=(a:Snapshot,b:Snapshot)=>a.raw===b.raw&&a.dev===b.dev&&a.ino===b.ino;
function stat(path:string){try{return lstatSync(path);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw failure();}}
const identity=(a:Stats,b:Stats)=>a.dev===b.dev&&a.ino===b.ino;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function registry(snapshot:Snapshot):Registry{
  if(snapshot.raw===null)return {workspaces:{}};
  let v:unknown;try{v=JSON.parse(snapshot.raw);}catch{throw failure();}
  if(!record(v)||Object.keys(v).length!==1||!record(v.workspaces))throw failure();
  return {workspaces:v.workspaces};
}
function entry(value:unknown):Entry{
  if(!record(value)||Object.keys(value).some(k=>!['provider','command','project','database','area','standalone'].includes(k))||
    value.provider!=='ytk'||typeof value.command!=='string'||!isAbsolute(value.command)||typeof value.project!=='string'||
    typeof value.database!=='string'||(value.area!==undefined&&typeof value.area!=='string')||
    (value.standalone!==undefined&&value.standalone!==true))throw failure();
  const e=value as Entry;
  storageArgs(e,'preview','reuse');return e;
}
function canonicalFile(path:string){
  if(!isAbsolute(path)||path.length>4096||/[\x00-\x1f\x7f-\x9f\p{Cf}]/u.test(path))throw failure();
  const c=realpathSync(path);if(!lstatSync(c).isFile())throw failure();return c;
}
function databasePath(path:string){
  if(!isAbsolute(path)||/[?#]/.test(path)||path.length>4096||/[\x00-\x1f\x7f-\x9f\p{Cf}]/u.test(path))throw failure();
  const parent=canonicalStorageParent(dirname(path));
  if(!lstatSync(parent).isDirectory())throw failure();
  const name=basename(path);
  if(!name||name==='.'||name==='..'||(process.platform==='win32'&&(/[:<>|"*]/.test(name)||/[. ]$/.test(name))))throw failure();
  const target=join(parent,name),s=stat(target);
  if(s&&(!s.isFile()||s.nlink!==1||s.size===0))throw failure();
  return target;
}
function existingDb(path:string){
  const s=stat(path);if(!s||!s.isFile()||s.nlink!==1||!s.size||realpathSync(path)!==path)throw failure();return s;
}
export function publishMemoryRegistry(agentDir:string,before:Snapshot,raw:string,assertCurrent:()=>void){
  const dir=directory(agentDir,true)!;
  const lock=join(agentDir,'.memory-registry-lock');
  try{mkdirSync(lock,{mode:0o700});}catch{throw failure();}
  const lockId=lstatSync(lock),temp=join(agentDir,'.memory-'+randomUUID()+'.tmp'),target=join(agentDir,'memory.json');
  let ownTemp=false;
  try{
    const verify=()=>{assertCurrent();const now=directory(agentDir,true),locked=stat(lock);
      if(!now||!identity(now,dir)||!locked?.isDirectory()||!identity(locked,lockId)||
        !same(before,readConfigSnapshot(agentDir,'memory.json')))throw failure();};
    verify();
    const fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);ownTemp=true;
    try{writeFileSync(fd,raw,'utf8');fsyncSync(fd);}finally{closeSync(fd);}
    verify();
    if(before.raw===null){linkSync(temp,target);unlinkSync(temp);}else renameSync(temp,target);
    ownTemp=false;
  }finally{
    const now=directory(agentDir,true),locked=stat(lock);
    if(now&&identity(now,dir)&&locked?.isDirectory()&&identity(locked,lockId)){
      if(ownTemp)try{unlinkSync(temp);}catch{/* preserve uncertain cleanup */}
      rmdirSync(lock);
    }
  }
}

/** Register only an exact, native-schema-ready scope. No automatic MCP start,
 * policy change, replacement of another scope, or destructive recovery.
 * Injected pin/runner are test ports; production release policy is absent. */
export async function registerYtk(ports:Ports,release:StorageRelease|undefined=approvedStorageRelease(),run:NativeRun=runNativeStorage){
  if(!release||release.platform!==process.platform||release.arch!==process.arch)
    return {status:'blocked' as const,reason:'Falta release YTK firmado y compatible con init/standalone MCP.'};
  const pin=Object.freeze({...release});
  if(!ports.interactive)return {status:'blocked' as const,reason:'Registro requiere terminal interactiva.'};
  const {agentDir,signal}=ports;
  check(signal);requireMemoryEnabled(agentDir,ports.cwd);
  if(!isAbsolute(agentDir)||!directory(agentDir,true))throw failure();
  const cwd=realpathSync(ports.cwd),before=readConfigSnapshot(agentDir,'memory.json'),current=registry(before);
  const prior=Object.hasOwn(current.workspaces,cwd)?entry(current.workspaces[cwd]):undefined;
  const assertRegistry=()=>{check(signal);requireMemoryEnabled(agentDir,ports.cwd);
    if(realpathSync(ports.cwd)!==cwd||!same(before,readConfigSnapshot(agentDir,'memory.json')))throw failure();};
  const ask=async(description:string)=>{assertRegistry();const answer=await ports.ask(description);assertRegistry();return answer.trim();};
  let command:string,selection:StorageSelection,intent:StorageIntent;
  if(prior){
    // Retain existing database, project and area. Only add standalone when
    // the same binary and scope are approved; upgrades are a separate action.
    command=canonicalFile(prior.command);
    selection={project:prior.project,database:databasePath(prior.database),...(prior.area?{area:prior.area}:{})};
    intent='reuse';
    existingDb(selection.database);
  }else{
    const chosen=await ask('YTK: create = crear base nueva; reuse = vincular una base existente. Escribí create o reuse (Esc cancela).');
    if(chosen!=='create'&&chosen!=='reuse')return {status:'rejected' as const,phase:'selection' as const};
    intent=chosen;
    const managed=join(agentDir,'components','ytk-memory',pin.version,process.platform==='win32'?'ytk-memory.exe':'ytk-memory');
    const binary=await ask('Ruta absoluta del binario YTK aprobado. Enter usa el administrado: '+JSON.stringify(managed));
    command=canonicalFile(binary||managed);
    const key=createHash('sha256').update(process.platform==='win32'?cwd.toLowerCase():cwd).digest('hex').slice(0,16);
    const suggested=basename(cwd).replace(/[^a-zA-Z0-9_-]/g,'-').slice(0,60)+'-'+key;
    const project=await ask('ID exacto del proyecto YTK (Enter: '+suggested+'). Para reutilizar memoria ingresá su ID previo.');
    if(intent==='reuse'&&!project)throw new Error('Reutilización exige ID explícito del proyecto existente.');
    const defaultDb=join(agentDir,'ytk-'+key+'.sqlite');
    const database=await ask(intent==='create'?'Ruta absoluta de base nueva. Enter usa '+JSON.stringify(defaultDb):'Ruta absoluta de la base existente (obligatoria).');
    if(intent==='reuse'&&!database)throw failure();
    const area=await ask('Área exacta de memoria (Enter: sin filtro de área).');
    selection={project:project||suggested,database:databasePath(database||defaultDb),...(area?{area}:{})};
  }
  storageArgs(selection,'preview',intent);
  assertTrustedStorageBinary(command,pin);
  let db=stat(selection.database);
  if(intent==='reuse')db=existingDb(selection.database);
  else if(db)throw failure();
  const parent=dirname(selection.database),parentId=lstatSync(parent);
  const lock=acquireWorkspaceLock(cwd,agentDir,signal);
  try{
    const assertCurrent=()=>{
      assertRegistry();assertTrustedStorageBinary(command,pin);
      const parentNow=lstatSync(parent);
      if(!parentNow.isDirectory()||!identity(parentNow,parentId)||canonicalStorageParent(parent)!==parent)throw failure();
      if(db){if(!identity(existingDb(selection.database),db))throw failure();}
      else if(stat(selection.database))throw failure();
    };
    const result=await initializeStorage(selection,intent,{
      signal,assertCurrent,approve:description=>ports.approve('Binario aprobado '+pin.version+' · SHA-256 '+pin.binarySha256+'\n'+JSON.stringify({command,cwd})+'\n'+description),
      run:async(args,signal)=>{
        assertCurrent();
        const response=await run(command,cwd,args,signal);
        if(intent==='create'&&args.includes('--confirm'))db=existingDb(selection.database);
        return response;
      }
    });
    if(result.status!=='ready-for-registry-review')return result;
    const next:Entry={provider:'ytk',command,project:selection.project,database:selection.database,
      ...(selection.area?{area:selection.area}:{}),standalone:true};
    // Do not change scope or binary of a prior entry.
    if(prior&&(canonicalFile(prior.command)!==next.command||databasePath(prior.database)!==next.database||
      prior.project!==next.project||prior.area!==next.area))throw failure();
    const raw=JSON.stringify({workspaces:{...current.workspaces,[cwd]:next}},null,2)+'\n';
    if(Buffer.byteLength(raw)>256*1024)throw failure();
    assertCurrent();
    if(!await ports.approve('Registrar solo el workspace actual en memory.json. No inicia MCP, no habilita política ni modifica otras entradas.\n'+
      JSON.stringify({workspace:cwd,before:prior??null,after:next},null,2)))
      return {status:'rejected' as const,phase:'registry' as const,storageReady:true};
    assertCurrent();
    if(raw!==before.raw)publishMemoryRegistry(agentDir,before,raw,assertCurrent);
    return {status:'registered' as const,registered:true,activated:false,health:'not-checked' as const};
  }finally{lock.release();}
}

/** Separate, explicit one-shot probe of a standalone registration. No memory
 * session or tools invoked. Startup can use WAL; availability is not cached. */
export async function probeRegisteredYtk(ports:Ports){
  if(!approvedStorageReleases().length)return {status:'blocked' as const,reason:'Falta release YTK firmado y compatible con standalone MCP.'};
  check(ports.signal);requireMemoryEnabled(ports.agentDir,ports.cwd);
  const config=readMemoryConfig(ports.cwd,ports.agentDir);
  if(!config?.standalone)return {status:'blocked' as const,reason:'Primero configurá el registro standalone del workspace.'};
  const pin=trustedStorageRelease(config.command);
  const lock=acquireWorkspaceLock(config.cwd,ports.agentDir,ports.signal);
  try{
    const result=await probeCapability(ports,{kind:'memory',requirement:'required'},{
      signal:ports.signal,interactive:ports.interactive,
      approve:async description=>{
        if(!await ports.approve(description+'\nRelease aprobado '+pin.version+' · SHA-256 '+pin.binarySha256))return false;
        const now=readMemoryConfig(ports.cwd,ports.agentDir);
        if(JSON.stringify(now)!==JSON.stringify(config))throw failure();
        assertTrustedStorageBinary(config.command,pin);return true;
      }
    });
    return {status:result.status==='available'&&result.phases.includes('closed')?'available' as const:'probe-failed' as const,
      checked:result.checked,phases:result.phases,reason:result.status};
  }finally{lock.release();}
}
