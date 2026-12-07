import {closeSync,constants,fstatSync,fsyncSync,linkSync,lstatSync,openSync,readSync,realpathSync,unlinkSync,writeFileSync} from 'node:fs';
import {dirname,isAbsolute,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {modelRoles,resolveProviderPreference,resolveRoleProviderRestriction,type FileSettings,type ModelRole} from '../config.ts';
import {readAuthPreference,resolveAuthPreference,assertAuthProvider,validAuthProvider} from '../configuration/authentication.ts';
import {parseRuntimeFile,runtimeSchema,type RuntimeFile,type RuntimeKey} from '../configuration/runtime-settings.ts';
import {directory,readConfigSnapshot,fail,MAX_BYTES,type Snapshot} from '../configuration/file.ts';
import {assertSettingsLabels,checkNotCancelled,commitPreference,safeLabel,settingsFrom} from './preferences.ts';

type Ports={cwd:string;agentDir:string;env:NodeJS.ProcessEnv;signal:AbortSignal;interactive:boolean;approve:(description:string)=>Promise<boolean>;ask:(description:string)=>Promise<string>};
export type Scope='user'|'project';
type Group='runtime'|'models';
// Exclude arbitrary title, telemetry opt-in, provider/auth trust, connector
// policies, registries, credentials, paths and workspace identities.
const runtimePortable=['timeoutMs','operationTimeoutMs','maxModelAttempts','maxRetries','retryBaseMs','retryCapMs','maxReportedTokens','telemetryMaxRuns','telemetryRetentionDays','tuiColor','tuiDefaultRoute','tuiMetricsWindow'] as const satisfies readonly RuntimeKey[];
const modelPortable=modelRoles.map(role=>'model.'+role);
type Bundle={schema:1;group:Group;values:Record<string,string|number|boolean|null>};
const keys=(group:Group)=>group==='runtime'?runtimePortable:modelPortable;
const invalid=()=>new Error('Bundle de preferencias inválido o no admitido. No se importó nada.');
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const same=(a:Snapshot,b:Snapshot)=>a.raw===b.raw&&a.dev===b.dev&&a.ino===b.ino;
export function editScopedRole(settings:FileSettings,role:ModelRole,value:string,field:'model'|'provider'):FileSettings{
  const next:FileSettings=structuredClone(settings);
  if(role==='default'){if(value==='--inherit')delete next[field];else next[field]=value;}
  else{
    const agents=next.agents??{},entry={...agents[role]};
    if(value==='--inherit')delete entry[field];else entry[field]=value;
    if(Object.keys(entry).length)agents[role]=entry;else delete agents[role];
    if(Object.keys(agents).length)next.agents=agents;else delete next.agents;
  }
  return next;
}
function scopeTarget(p:Ports,scope:Scope){
  if(scope==='user')return {agentDir:p.agentDir,projectCwd:undefined};
  const projectCwd=realpathSync(p.cwd);
  const agentDir=join(projectCwd,'.your-gear');
  const key=(path:string)=>process.platform==='win32'?path.toLowerCase():path;
  if(key(agentDir)===key(p.agentDir))throw new Error('Ámbito de proyecto coincide con el directorio de usuario.');
  return {agentDir,projectCwd};
}
/** Project edits cannot select another authenticated account. Validate both
 * stored and effective provider restrictions (without model calls). */
export async function editProjectPreference(p:Ports,args:readonly string[]){
  const [kind,a,b]=args,role=kind==='provider'?'default':a as ModelRole,value=kind==='provider'?a:b;
  if(!['model','provider','role-provider'].includes(kind)||args.length!==(kind==='provider'?2:3)||!modelRoles.includes(role)||
    kind==='role-provider'&&role==='default'||value!=='--inherit'&&!(kind==='model'?safeLabel(value):validAuthProvider(value)))throw invalid();
  const target=scopeTarget(p,'project'),before=readConfigSnapshot(target.agentDir,'config.json');
  const current=settingsFrom(before),next=editScopedRole(current,role,value,kind==='model'?'model':'provider');
  const userSnapshot=readConfigSnapshot(p.agentDir,'config.json'),authSnapshot=readConfigSnapshot(p.agentDir,'authentication.json');
  const user=settingsFrom(userSnapshot),auth=readAuthPreference(p.agentDir);
  if(kind!=='model'&&value!=='--inherit'){
    // Do not depend on an environment provider override to authorize stored selections.
    const provider=resolveProviderPreference({},user,next).value;
    const mode=resolveAuthPreference({},auth).mode;
    const effective=resolveProviderPreference(p.env,user,next).value,effectiveMode=resolveAuthPreference(p.env,auth).mode;
    if(mode==='invalid'||effectiveMode==='invalid'||mode==='pi-subscription'&&provider!=='openai'||effectiveMode==='pi-subscription'&&effective!=='openai')throw new Error('Proveedor incompatible con autenticación autorizada.');
    assertAuthProvider(auth,mode,provider);
    assertAuthProvider(auth,effectiveMode,effective);
    for(const r of modelRoles){
      const restriction=resolveRoleProviderRestriction(r,user,next).value;
      if(restriction&&(restriction!==provider||restriction!==effective))throw new Error('Restricción de proveedor incompatible con la autenticación autorizada.');
    }
  }
  const assertCurrent=()=>{
    if(realpathSync(p.cwd)!==target.projectCwd||!same(userSnapshot,readConfigSnapshot(p.agentDir,'config.json'))||
      !same(authSnapshot,readConfigSnapshot(p.agentDir,'authentication.json')))throw fail();
  };
  const status=await commitPreference({...p,...target,name:'config.json',before,next,assertCurrent});
  return {status,scope:'project' as const,note:'Solo config.json del proyecto actual; no cambia autenticación, permisos ni una ejecución activa.'};
}
export function parseBundle(raw:string):Bundle{
  if(Buffer.byteLength(raw)>MAX_BYTES)throw invalid();
  let parsed:unknown;try{parsed=JSON.parse(raw);}catch{throw invalid();}
  if(!object(parsed)||Object.keys(parsed).sort().join(',')!=='group,schema,values'||parsed.schema!==1||
    (parsed.group!=='runtime'&&parsed.group!=='models')||!object(parsed.values)||!Object.keys(parsed.values).length)throw invalid();
  const group=parsed.group,values:Bundle['values']={};
  for(const [key,value] of Object.entries(parsed.values)){
    if(!(keys(group) as readonly string[]).includes(key))throw invalid();
    if(value!==null){
      if(group==='models'){if(!safeLabel(value))throw invalid();}
      else{
        const field=runtimeSchema[key as RuntimeKey];
        if(field.kind==='integer'&&(typeof value!=='number'||!Number.isSafeInteger(value)||value<field.min||value>field.max)||
          field.kind==='boolean'&&typeof value!=='boolean'||
          field.kind==='enum'&&(typeof value!=='string'||!(field.choices as readonly string[]).includes(value))||
          field.kind==='title')throw invalid();
      }
    }
    values[key]=value as Bundle['values'][string];
  }
  return {schema:1,group,values};
}
function selection(group:Group,available:readonly string[],raw:string){
  const selected=raw==='all'?available:raw.split(',').map(v=>v.trim());
  if(!selected.length||new Set(selected).size!==selected.length||selected.some(k=>!available.includes(k)||!(keys(group) as readonly string[]).includes(k)))throw invalid();
  return selected;
}
function groupFile(group:Group){return group==='runtime'?'runtime.json' as const:'config.json' as const;}
function runtimeFrom(s:Snapshot):RuntimeFile{return s.raw===null?{schema:1,values:{}}:parseRuntimeFile(s.raw);}
export function makeBundle(group:Group,before:Snapshot,selected:readonly string[]):Bundle{
  const values:Bundle['values']={};
  const runtime=group==='runtime'?runtimeFrom(before):undefined;
  const models=group==='models'?settingsFrom(before):undefined;
  if(models)assertSettingsLabels(models);
  for(const key of selected){
    if(group==='runtime')values[key]=runtime!.values[key as RuntimeKey]??null;
    else{
      const role=key.slice(6) as ModelRole;
      values[key]=(role==='default'?models!.model:models!.agents?.[role]?.model)??null;
    }
  }
  return parseBundle(JSON.stringify({schema:1,group,values}));
}
export function applyBundle(bundle:Bundle,before:Snapshot,selected:readonly string[]):RuntimeFile|FileSettings{
  if(bundle.group==='runtime'){
    const values:Record<string,unknown>={...runtimeFrom(before).values};
    for(const key of selected){if(bundle.values[key]===null)delete values[key];else values[key]=bundle.values[key];}
    return parseRuntimeFile(JSON.stringify({schema:1,values}));
  }
  let next=settingsFrom(before);assertSettingsLabels(next);
  for(const key of selected)next=editScopedRole(next,key.slice(6) as ModelRole,bundle.values[key]===null?'--inherit':String(bundle.values[key]),'model');
  return next;
}
function safeRead(path:string){
  if(!isAbsolute(path)||path.length>4096||/[\x00-\x1f\x7f]/.test(path))throw invalid();
  const s=lstatSync(path);
  if(!s.isFile()||s.nlink!==1||s.size>MAX_BYTES||realpathSync(path)!==path||realpathSync(dirname(path))!==dirname(path))throw invalid();
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const opened=fstatSync(fd);
    if(!opened.isFile()||opened.nlink!==1||opened.dev!==s.dev||opened.ino!==s.ino||opened.size!==s.size)throw invalid();
    const buffer=Buffer.alloc(MAX_BYTES+1);let used=0;
    while(used<buffer.length){const n=readSync(fd,buffer,used,buffer.length-used,null);if(!n)break;used+=n;}
    const after=fstatSync(fd);
    if(used!==opened.size||used>MAX_BYTES||after.size!==opened.size||after.mtimeMs!==opened.mtimeMs||after.nlink!==1)throw invalid();
    return {raw:new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,used)),dev:s.dev,ino:s.ino};
  }finally{closeSync(fd);}
}
function publishBundle(agentDir:string,bundle:Bundle){
  const owner=directory(agentDir,true,true)!;
  const folder=join(agentDir,'preference-bundles'),folderId=directory(folder,true,true)!;
  const verify=()=>{const a=directory(agentDir,true),f=directory(folder,true);if(!a||!f||a.dev!==owner.dev||a.ino!==owner.ino||f.dev!==folderId.dev||f.ino!==folderId.ino)throw fail();};
  verify();
  const id=randomUUID(),temp=join(folder,'.'+id+'.tmp'),path=join(folder,bundle.group+'-'+id+'.json');
  const fd=openSync(temp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);
  try{
    try{writeFileSync(fd,JSON.stringify(bundle,null,2)+'\n');fsyncSync(fd);}finally{closeSync(fd);}
    verify();linkSync(temp,path);return realpathSync(path);
  }finally{try{verify();unlinkSync(temp);}catch{/* preserve uncertain paths for manual review */}}
}
function scope(raw:string):Scope{if(raw!=='user'&&raw!=='project')throw invalid();return raw;}
function group(raw:string):Group{if(raw!=='runtime'&&raw!=='models')throw invalid();return raw;}
export async function portablePreferences(p:Ports,action:string){
  if(!p.interactive)throw new Error('Portabilidad requiere terminal interactiva; Esc cancela.');
  const ask=async(text:string)=>{checkNotCancelled(p.signal);const value=await p.ask(text);checkNotCancelled(p.signal);if(!value)throw new Error('Portabilidad cancelada.');return value;};
  if(action==='export'){
    const g=group(await ask('Grupo a exportar: runtime (sin activaciones ni título) o models (solo IDs; pueden ser privados).'));
    const s=scope(await ask('Ámbito origen: user o project (runtime solo user).'));
    if(g==='runtime'&&s==='project')throw invalid();
    const target=scopeTarget(p,s),name=groupFile(g),before=readConfigSnapshot(target.agentDir,name);
    const available=keys(g),selected=selection(g,available,await ask('Campos separados por coma, o all: '+available.join(', ')));
    const bundle=makeBundle(g,before,selected);
    if(!await p.approve('Exportar únicamente estos valores guardados (null = heredar). Sin overrides ni autoridad. Archivo nuevo en preference-bundles del usuario. Revisá los IDs antes de compartir.\n'+JSON.stringify(bundle,null,2)))return {status:'rejected'};
    checkNotCancelled(p.signal);
    if(!same(before,readConfigSnapshot(target.agentDir,name))||target.projectCwd&&realpathSync(p.cwd)!==target.projectCwd)throw fail();
    return {status:'exported',path:publishBundle(p.agentDir,bundle),group:g,fields:selected};
  }
  if(action!=='preview'&&action!=='import')throw invalid();
  const path=await ask('Ruta absoluta canónica del bundle JSON (archivo local regular, sin enlaces).');
  const input=safeRead(path),bundle=parseBundle(input.raw);
  const s=scope(await ask('Ámbito destino: user o project (runtime solo user).'));
  if(bundle.group==='runtime'&&s==='project')throw invalid();
  const target=scopeTarget(p,s),name=groupFile(bundle.group),before=readConfigSnapshot(target.agentDir,name);
  const selected=selection(bundle.group,Object.keys(bundle.values),await ask('Campos a restaurar separados por coma, o all: '+Object.keys(bundle.values).join(', ')));
  const next=applyBundle(bundle,before,selected);
  const summary={group:bundle.group,scope:s,fields:selected,before:makeBundle(bundle.group,before,selected).values,after:makeBundle(bundle.group,{raw:JSON.stringify(next)},selected).values};
  if(action==='preview')return {status:'preview',...summary,note:'Sin escritura ni aprobación de importación. Entorno y capas superiores prevalecen.'};
  const assertCurrent=()=>{
    if(!same(input,safeRead(path))||target.projectCwd&&realpathSync(p.cwd)!==target.projectCwd)throw fail();
  };
  const status=await commitPreference({...p,...target,name,before,next,assertCurrent,approve:description=>p.approve('Restauración selectiva: '+JSON.stringify(summary,null,2)+'\n'+description)});
  return {status,...summary};
}
