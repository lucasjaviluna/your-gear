import {closeSync,constants,fstatSync,fsyncSync,lstatSync,mkdirSync,openSync,readSync,renameSync,rmdirSync,unlinkSync,writeFileSync,linkSync,type Stats} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {parseFileSettings,type FileSettings} from '../config.ts';
import {parseConnectorPolicy,type ConnectorPolicy} from '../connectors/policy.ts';
import {parseRuntimeFile,type RuntimeFile} from '../configuration/runtime-settings.ts';

const MAX_BYTES=32*1024;
type Name='config.json'|'connectors.json'|'runtime.json';
type Snapshot={raw:string|null;dev?:number;ino?:number};
const fail=()=>new Error('Configuración local insegura, ilegible o modificada. Revisá el archivo antes de continuar.');
function stat(path:string):Stats|undefined{
  try{return lstatSync(path);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw fail();}
}
const owned=(s:Stats)=>typeof process.getuid!=='function'||s.uid===process.getuid();
function directory(path:string,user:boolean,create=false):Stats|undefined{
  let s=stat(path);
  if(!s&&create){try{mkdirSync(path,{mode:0o700});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw fail();}s=stat(path);}
  if(s&&(!s.isDirectory()||(user&&(!owned(s)||(process.platform!=='win32'&&(s.mode&0o022)!==0)))))throw fail();
  return s;
}
export function readConfigSnapshot(dir:string,name:Name,user=true):Snapshot{
  if(!directory(dir,user))return {raw:null};
  const path=join(dir,name),before=stat(path);
  if(!before)return {raw:null};
  if(!before.isFile()||before.nlink!==1||before.size>MAX_BYTES||(user&&(!owned(before)||(process.platform!=='win32'&&(before.mode&0o022)!==0))))throw fail();
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const opened=fstatSync(fd);
    if(!opened.isFile()||opened.nlink!==1||opened.dev!==before.dev||opened.ino!==before.ino||opened.size>MAX_BYTES||(user&&(!owned(opened)||(process.platform!=='win32'&&(opened.mode&0o022)!==0))))throw fail();
    const buffer=Buffer.alloc(MAX_BYTES+1);let used=0;
    while(used<buffer.length){const n=readSync(fd,buffer,used,buffer.length-used,null);if(!n)break;used+=n;}
    const after=fstatSync(fd);
    if(used>MAX_BYTES||used!==opened.size||after.size!==opened.size||after.mtimeMs!==opened.mtimeMs||after.nlink!==1)throw fail();
    return {raw:new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,used)),dev:opened.dev,ino:opened.ino};
  }catch{throw fail();}finally{closeSync(fd);}
}
export function settingsFrom(snapshot:Snapshot):FileSettings{
  if(snapshot.raw===null)return {};
  try{return parseFileSettings(snapshot.raw,'config.json');}catch{throw new Error('config.json inválido. Solo se admiten provider, model y preferencias de agentes.');}
}
export function policyFrom(snapshot:Snapshot):ConnectorPolicy{
  if(snapshot.raw===null)return {schema:1};
  try{return parseConnectorPolicy(snapshot.raw);}catch{throw new Error('connectors.json inválido. Revisá schema 1 y flags booleanos.');}
}
const unchanged=(a:Snapshot,b:Snapshot)=>a.raw===b.raw&&a.dev===b.dev&&a.ino===b.ino;
export function checkNotCancelled(signal:AbortSignal){if(signal.aborted)throw new Error('Configuración cancelada.');}
export function safeLabel(value:unknown,max=128):value is string{
  return typeof value==='string'&&value.length<=max&&value.trim()===value&&/^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/.test(value)&&!value.includes('://');
}
export function assertSettingsLabels(settings:FileSettings){
  for(const entry of [settings,...Object.values(settings.agents??{})]){
    if(entry.provider!==undefined&&!safeLabel(entry.provider,64)||entry.model!==undefined&&!safeLabel(entry.model))
      throw new Error('Preferencias contienen identificadores no admitidos para edición guiada. Revisá config.json manualmente.');
  }
}
export function assertPolicyLabels(policy:ConnectorPolicy){
  if(Object.keys(policy.mcpServers??{}).some(name=>name.length>64))throw new Error('Nombre MCP demasiado largo para edición guiada.');
}
/** Only the user directory and the three preference files can be edited.
 * No credentials, registries, project files or workspace locks are written. */
export async function commitPreference(options:{agentDir:string;name:Name;before:Snapshot;next:FileSettings|ConnectorPolicy|RuntimeFile;signal:AbortSignal;
  interactive:boolean;approve:(description:string)=>Promise<boolean>}){
  const {agentDir,name,before,next,signal}=options;
  checkNotCancelled(signal);
  if(name==='config.json'){assertSettingsLabels(settingsFrom(before));assertSettingsLabels(next as FileSettings);}
  else if(name==='connectors.json'){assertPolicyLabels(policyFrom(before));assertPolicyLabels(next as ConnectorPolicy);}
  else if(before.raw!==null)parseRuntimeFile(before.raw);
  const raw=JSON.stringify(next,null,2)+'\n';
  if(Buffer.byteLength(raw)>MAX_BYTES)throw fail();
  if(name==='config.json')parseFileSettings(raw,name);else if(name==='connectors.json')parseConnectorPolicy(raw);else parseRuntimeFile(raw);
  if(before.raw===raw)return 'unchanged' as const;
  if(!options.interactive)throw new Error('La edición de preferencias requiere terminal interactiva.');
  const beforeValue=before.raw===null?null:JSON.parse(before.raw);
  if(!await options.approve('Actualizar preferencias del usuario ('+name+'). No inicia modelos/conectores ni concede permisos.\n'+
    (name==='connectors.json'?'RAG solo laboratorio sintético. Habilitar no valida disponibilidad ni autoriza llamadas.\n':name==='runtime.json'?'Preferencias no secretas de usuario. Overrides de entorno prevalecen; no cambia un run activo.\n':'No guarda credenciales. Las variables de entorno y el proyecto pueden prevalecer.\n')+
    'Antes:\n'+JSON.stringify(beforeValue,null,2)+'\nDespués (contenido exacto):\n'+raw))return 'rejected' as const;
  checkNotCancelled(signal);
  const dir=directory(agentDir,true,true)!;
  const lock=join(agentDir,'.preferences-lock');
  try{mkdirSync(lock,{mode:0o700});}catch{throw new Error('Preferencias ocupadas; no se modificó el archivo. Revisá .preferences-lock si quedó de una interrupción.');}
  const temp=join(agentDir,'.preferences-'+randomUUID()+'.tmp'),target=join(agentDir,name);
  let ownsTemp=false;
  try{
    const current=directory(agentDir,true);
    if(!current||current.dev!==dir.dev||current.ino!==dir.ino||!unchanged(before,readConfigSnapshot(agentDir,name)))throw fail();
    checkNotCancelled(signal);
    const fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);ownsTemp=true;
    try{writeFileSync(fd,raw,'utf8');fsyncSync(fd);}finally{closeSync(fd);}
    checkNotCancelled(signal);
    if(!unchanged(before,readConfigSnapshot(agentDir,name)))throw fail();
    // Exclusive first publication, atomic replacement for an existing snapshot.
    if(before.raw===null){linkSync(temp,target);unlinkSync(temp);}else renameSync(temp,target);
    ownsTemp=false;
    return 'updated' as const;
  }catch{throw fail();}
  finally{
    if(ownsTemp)try{unlinkSync(temp);}catch{/* never delete unrelated files */}
    try{rmdirSync(lock);}catch{/* manual reconciliation; no recursive removal */}
  }
}
