import {execFile} from 'node:child_process';
import {lstatSync,realpathSync} from 'node:fs';
import {win32} from 'node:path';
import {WINDOWS_CREDENTIAL_SCRIPT} from './windows-credential-script.ts';
import {GearFailure} from '../reliability/failure.ts';
import {assertAuthProvider,resolveAuthPreference,validAuthProvider,type AuthPreference} from './authentication.ts';

export const MAX_SECRET=4096;
export const validSecret=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=MAX_SECRET&&!/[^\x21-\x7e]/.test(value);
export interface CredentialStore{
  readonly backend:string;
  readonly maxSecretBytes?:number;
  lookup(provider:string,signal:AbortSignal):Promise<string>;
  save(provider:string,secret:string,signal:AbortSignal):Promise<void>;
  clear(provider:string,signal:AbortSignal):Promise<void>;
}
const unavailable=()=>new GearFailure('authentication-required','Almacén seguro no disponible, bloqueado o sin credencial. Revisá el gestor de credenciales del sistema o YOUR_GEAR_API_KEY.');
function providerAttrs(provider:string){
  if(!validAuthProvider(provider))throw new GearFailure('invalid-configuration','Proveedor de credenciales inválido.');
  return ['application','your-gear','credential','api-key','provider',provider];
}
type SecretTool=(args:readonly string[],input:string|undefined,signal:AbortSignal)=>Promise<string>;
/** Linux libsecret adapter. The secret is stdin until EOF (no added newline);
 * lookup returns bytes on a pipe. Never use search or print raw tool output. */
export function secretServiceStore(run:SecretTool):CredentialStore{
  const invoke=async(args:readonly string[],input:string|undefined,signal:AbortSignal)=>{
    if(signal.aborted)throw unavailable();
    try{const output=await run(args,input,signal);if(signal.aborted)throw unavailable();return output;}
    catch{throw unavailable();}
  };
  return Object.freeze({
    backend:'linux-secret-service',maxSecretBytes:MAX_SECRET,
    async lookup(provider:string,signal:AbortSignal){
      const value=await invoke(['lookup',...providerAttrs(provider)],undefined,signal);
      if(!validSecret(value))throw unavailable();
      return value;
    },
    async save(provider:string,secret:string,signal:AbortSignal){
      if(!validSecret(secret))throw new GearFailure('invalid-configuration','Credencial inválida. Se admite una clave ASCII sin espacios ni controles, hasta 4096 caracteres.');
      await invoke(['store','--label=Your Gear API key ('+provider+')',...providerAttrs(provider)],secret,signal);
    },
    async clear(provider:string,signal:AbortSignal){await invoke(['clear',...providerAttrs(provider)],undefined,signal);},
  });
}

export const PORTABLE_SECRET_LIMIT=2560;
export type NativeToolResult={status:number;stdout:string};
export type NativeTool=(args:readonly string[],input:string|undefined,signal:AbortSignal)=>Promise<NativeToolResult>;
async function callNative(run:NativeTool,args:readonly string[],input:string|undefined,signal:AbortSignal){
  if(signal.aborted)throw unavailable();
  try{
    const result=await run(args,input,signal);
    if(signal.aborted||!Number.isInteger(result.status)||result.stdout.length>8192)throw unavailable();
    return result;
  }catch{throw unavailable();}
}
function requireProvider(provider:string){
  if(!validAuthProvider(provider))throw new GearFailure('invalid-configuration','Proveedor de credenciales inválido.');
}
function requirePortableSecret(secret:string){
  if(!validSecret(secret)||secret.length>PORTABLE_SECRET_LIMIT)
    throw new GearFailure('invalid-configuration','La clave debe tener hasta 2560 caracteres ASCII imprimibles sin espacios.');
}
/** Apple security reads one bounded command from a pipe. Encode only within
 * the encrypted Keychain entry to keep the tokenizer away from secret syntax.
 * This is encoding, not encryption. No -A, no wildcard/account enumeration. */
export function macKeychainStore(run:NativeTool):CredentialStore{
  const service='com.your-gear.api-key.v1';
  const login=async(signal:AbortSignal)=>{
    const result=await callNative(run,['login-keychain','-d','user'],undefined,signal);
    const match=/^\s*"([^"\\\r\n]+)"\s*$/.exec(result.stdout);
    const path=match?.[1];
    if(result.status!==0||!path||!path.startsWith('/')||/[^\x20-\x7e]/.test(path)||Buffer.byteLength(path)>512)throw unavailable();
    return path;
  };
  const read=async(provider:string,path:string,signal:AbortSignal)=>{
    const r=await callNative(run,['find-generic-password','-s',service,'-a',provider,'-w',path],undefined,signal);
    if(r.status!==0)throw unavailable();
    const value=r.stdout.replace(/\r?\n$/,'');
    if(!value.startsWith('yg1_')||/[^A-Za-z0-9_-]/.test(value))throw unavailable();
    const encoded=value.slice(4),secret=Buffer.from(encoded,'base64url').toString('utf8');
    if(!validSecret(secret)||secret.length>PORTABLE_SECRET_LIMIT||Buffer.from(secret,'utf8').toString('base64url')!==encoded)throw unavailable();
    return secret;
  };
  return Object.freeze({
    backend:'macos-keychain',maxSecretBytes:PORTABLE_SECRET_LIMIT,
    async lookup(provider:string,signal:AbortSignal){requireProvider(provider);return read(provider,await login(signal),signal);},
    async save(provider:string,secret:string,signal:AbortSignal){
      requireProvider(provider);requirePortableSecret(secret);
      const path=await login(signal);
      const encoded='yg1_'+Buffer.from(secret,'utf8').toString('base64url');
      // Apple security -i has a 4096-byte line limit; reserve space for NUL/newline.
      const command='add-generic-password -U -s '+service+' -a '+provider+' -w '+encoded+' "'+path+'"\n';
      if(Buffer.byteLength(command)>4000)throw unavailable();
      const r=await callNative(run,['-i'],command,signal);
      // Batch exit alone does not prove the command succeeded.
      if(r.status!==0||await read(provider,path,signal)!==secret)throw unavailable();
    },
    async clear(provider:string,signal:AbortSignal){
      requireProvider(provider);const path=await login(signal);
      const args=['-s',service,'-a',provider,path];
      const removed=await callNative(run,['delete-generic-password',...args],undefined,signal);
      if(removed.status!==0&&removed.status!==44)throw unavailable();
      // 44 = errSecItemNotFound for security. Never dump the keychain.
      const check=await callNative(run,['find-generic-password',...args],undefined,signal);
      if(check.status!==44)throw unavailable();
    },
  });
}
export function windowsCredentialStore(run:NativeTool):CredentialStore{
  const args=['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(WINDOWS_CREDENTIAL_SCRIPT,'utf16le').toString('base64')];
  const invoke=async(operation:'lookup'|'save'|'clear',provider:string,secret:string,signal:AbortSignal)=>{
    requireProvider(provider);
    const r=await callNative(run,args,operation+'\n'+provider+'\n'+secret,signal);
    if(r.status!==0)throw unavailable();
    return r.stdout;
  };
  return Object.freeze({
    backend:'windows-credential-manager',maxSecretBytes:PORTABLE_SECRET_LIMIT,
    async lookup(provider:string,signal:AbortSignal){
      const value=await invoke('lookup',provider,'',signal);
      if(!value.startsWith('found\n'))throw unavailable();
      const secret=value.slice(6);requirePortableSecret(secret);return secret;
    },
    async save(provider:string,secret:string,signal:AbortSignal){
      requirePortableSecret(secret);
      if(await invoke('save',provider,secret,signal)!=='ok')throw unavailable();
    },
    async clear(provider:string,signal:AbortSignal){
      if(await invoke('clear',provider,'',signal)!=='ok')throw unavailable();
    },
  });
}
function trustedPosixExecutable(path:string,parents:readonly string[]){
  try{
    if(realpathSync(path)!==path)return false;
    for(const dir of parents){const info=lstatSync(dir);if(!info.isDirectory()||info.uid!==0||(info.mode&0o022)!==0)return false;}
    const info=lstatSync(path);
    return info.isFile()&&info.uid===0&&(info.mode&0o022)===0&&(info.mode&0o111)!==0;
  }catch{return false;}
}
/** Explicit absolute executable and cwd, private pipes, no shell. Never
 * propagate subprocess stderr or raw error objects (which can include stdin/stdout). */
export function nativeTool(command:string,cwd:string,env:NodeJS.ProcessEnv):NativeTool{
  return (args,input,signal)=>new Promise((resolve,reject)=>{
    if(signal.aborted){reject(unavailable());return;}
    const child=execFile(command,[...args],{cwd,env,encoding:'utf8',windowsHide:true,timeout:20000,maxBuffer:8192,killSignal:'SIGKILL',signal},(error,stdout)=>{
      if(signal.aborted||error&&typeof error.code!=='number'){reject(unavailable());return;}
      resolve({status:error?error.code as number:0,stdout});
    });
    child.stdin?.on('error',()=>{/* execFile callback owns failure */});
    child.stdin?.end(input);
  });
}
export function nativeCredentialStore(platform=process.platform,env:NodeJS.ProcessEnv=process.env):CredentialStore|undefined{
  // Platform override is diagnostic-only; do not execute another OS adapter.
  if(platform!==process.platform)return undefined;
  if(platform==='win32'){
    // SystemRoot is the host environment, not repository configuration. Do not
    // resolve powershell from PATH, current directory, user profiles or modules.
    const root=process.env.SystemRoot;
    if(!root||root.trim()!==root||!/^[A-Za-z]:\\[^<>:"|?*\r\n]+$/.test(root)||win32.normalize(root)!==root)return undefined;
    const system=win32.join(root,'System32'),psHome=win32.join(system,'WindowsPowerShell','v1.0'),command=win32.join(psHome,'powershell.exe');
    try{if(!lstatSync(command).isFile()||realpathSync(command).toLowerCase()!==command.toLowerCase())return undefined;}catch{return undefined;}
    const childEnv:NodeJS.ProcessEnv={SystemRoot:root,WINDIR:root,PATH:system,PSModulePath:win32.join(psHome,'Modules')};
    for(const key of ['TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','HOMEDRIVE','HOMEPATH'] as const)
      if(process.env[key]!==undefined)childEnv[key]=process.env[key];
    return windowsCredentialStore(nativeTool(command,system,childEnv));
  }
  if(platform==='darwin'){
    const command='/usr/bin/security';
    if(!trustedPosixExecutable(command,['/','/usr','/usr/bin']))return undefined;
    const childEnv:NodeJS.ProcessEnv={PATH:'/usr/bin:/bin',LANG:'C'};
    if(env.HOME!==undefined)childEnv.HOME=env.HOME;
    return macKeychainStore(nativeTool(command,'/',childEnv));
  }
  if(platform!=='linux')return undefined;
  const command='/usr/bin/secret-tool';
  if(!trustedPosixExecutable(command,['/','/usr','/usr/bin']))return undefined;
  const childEnv:NodeJS.ProcessEnv={PATH:'/usr/bin:/bin',LANG:'C'};
  for(const key of ['HOME','DBUS_SESSION_BUS_ADDRESS','XDG_RUNTIME_DIR','DISPLAY','WAYLAND_DISPLAY','XAUTHORITY'] as const)
    if(env[key]!==undefined)childEnv[key]=env[key];
  const run=nativeTool(command,'/',childEnv);
  return secretServiceStore(async(args,input,signal)=>{
    const r=await run(args,input,signal);if(r.status!==0)throw unavailable();return r.stdout;
  });
}

/** Legacy environment credential remains first. Managed lookup is restricted to
 * the explicitly saved API provider, never a repository-selected account.
 * No mutation of process.env; no lookup in subscription mode. */
export async function managedApiKey(auth:AuthPreference,env:NodeJS.ProcessEnv,provider:string,signal:AbortSignal,store:CredentialStore|undefined):Promise<string|undefined>{
  if(resolveAuthPreference(env,auth).mode!=='api-key')return undefined;
  assertAuthProvider(auth,'api-key',provider);
  if(env.YOUR_GEAR_API_KEY?.trim()||auth.mode!=='api-key'||!store)return undefined;
  const value=await store.lookup(auth.provider,signal);
  if(signal.aborted||!validSecret(value))throw unavailable();
  return value;
}
