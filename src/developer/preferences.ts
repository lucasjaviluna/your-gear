import {closeSync,constants,fsyncSync,mkdirSync,openSync,renameSync,rmdirSync,unlinkSync,writeFileSync,linkSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {parseFileSettings,type FileSettings} from '../config.ts';
import {parseConnectorPolicy,type ConnectorPolicy} from '../connectors/policy.ts';
import {parseRuntimeFile,type RuntimeFile} from '../configuration/runtime-settings.ts';
import {parseAuthPreference,type AuthPreference} from '../configuration/authentication.ts';
import {readConfigSnapshot,directory,fail,MAX_BYTES,type PreferenceFile,type Snapshot} from '../configuration/file.ts';
export {readConfigSnapshot} from '../configuration/file.ts';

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
/** User preferences or explicit config.json of the canonical current project. No credential or registry writes. */
export async function commitPreference(options:{agentDir:string;name:PreferenceFile;before:Snapshot;next:FileSettings|ConnectorPolicy|RuntimeFile|AuthPreference;signal:AbortSignal;
  projectCwd?:string;assertCurrent?:()=>void;interactive:boolean;approve:(description:string)=>Promise<boolean>}){
  const {agentDir,name,before,next,signal}=options;
  const project=options.projectCwd;
  if(project&&(name!=='config.json'||realpathSync(project)!==project||agentDir!==join(project,'.your-gear')))throw fail();
  const verify=()=>{if(project&&realpathSync(project)!==project)throw fail();options.assertCurrent?.();};
  verify();
  checkNotCancelled(signal);
  if(name==='config.json'){assertSettingsLabels(settingsFrom(before));assertSettingsLabels(next as FileSettings);}
  else if(name==='connectors.json'){assertPolicyLabels(policyFrom(before));assertPolicyLabels(next as ConnectorPolicy);}
  else if(name==='authentication.json'){if(before.raw!==null)parseAuthPreference(before.raw);}
  else if(before.raw!==null)parseRuntimeFile(before.raw);
  const raw=JSON.stringify(next,null,2)+'\n';
  if(Buffer.byteLength(raw)>MAX_BYTES)throw fail();
  if(name==='config.json')parseFileSettings(raw,name);else if(name==='connectors.json')parseConnectorPolicy(raw);else if(name==='authentication.json')parseAuthPreference(raw);else parseRuntimeFile(raw);
  if(before.raw===raw)return 'unchanged' as const;
  if(!options.interactive)throw new Error('La edición de preferencias requiere terminal interactiva.');
  const beforeValue=before.raw===null?null:JSON.parse(before.raw);
  if(!await options.approve('Actualizar preferencias '+(project?'del proyecto actual '+JSON.stringify(project):'del usuario')+' ('+name+'). No inicia modelos/conectores ni concede permisos.\n'+
    (name==='connectors.json'?'RAG solo laboratorio sintético. Habilitar no valida disponibilidad ni autoriza llamadas.\n':name==='authentication.json'?'Autenticación de usuario: api-key habilita uso facturable por API para el proveedor indicado; pi-subscription no usa API key. El entorno explícito prevalece. No guarda credenciales ni inicia inferencia.\n':name==='runtime.json'?'Preferencias no secretas de usuario. Overrides de entorno prevalecen; no cambia un run activo.\n':'No guarda credenciales. Las variables de entorno y el proyecto pueden prevalecer.\n')+
    'Antes:\n'+JSON.stringify(beforeValue,null,2)+'\nDespués (contenido exacto):\n'+raw))return 'rejected' as const;
  checkNotCancelled(signal);
  verify();
  const dir=directory(agentDir,true,true)!;
  const lock=join(agentDir,'.preferences-lock');
  try{mkdirSync(lock,{mode:0o700});}catch{throw new Error('Preferencias ocupadas; no se modificó el archivo. Revisá .preferences-lock si quedó de una interrupción.');}
  const temp=join(agentDir,'.preferences-'+randomUUID()+'.tmp'),target=join(agentDir,name);
  let ownsTemp=false;
  try{
    verify();
    const current=directory(agentDir,true);
    if(!current||current.dev!==dir.dev||current.ino!==dir.ino||!unchanged(before,readConfigSnapshot(agentDir,name)))throw fail();
    checkNotCancelled(signal);
    const fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);ownsTemp=true;
    try{writeFileSync(fd,raw,'utf8');fsyncSync(fd);}finally{closeSync(fd);}
    checkNotCancelled(signal);
    verify();
    const finalDir=directory(agentDir,true);
    if(!finalDir||finalDir.dev!==dir.dev||finalDir.ino!==dir.ino||!unchanged(before,readConfigSnapshot(agentDir,name)))throw fail();
    // Exclusive first publication, atomic replacement for an existing snapshot.
    if(before.raw===null){linkSync(temp,target);unlinkSync(temp);}else renameSync(temp,target);
    ownsTemp=false;
    return 'updated' as const;
  }catch{throw fail();}
  finally{
    const stillOwned=()=>{try{const d=directory(agentDir,true);return !!d&&d.dev===dir.dev&&d.ino===dir.ino;}catch{return false;}};
    if(ownsTemp&&stillOwned())try{unlinkSync(temp);}catch{/* never delete unrelated files */}
    if(stillOwned())try{rmdirSync(lock);}catch{/* manual reconciliation; no recursive removal */}
  }
}
