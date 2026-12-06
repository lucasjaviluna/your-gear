import {execFile} from 'node:child_process';
import {lstatSync,realpathSync} from 'node:fs';
import {GearFailure} from '../reliability/failure.ts';
import {assertAuthProvider,resolveAuthPreference,validAuthProvider,type AuthPreference} from './authentication.ts';

export const MAX_SECRET=4096;
export const validSecret=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=MAX_SECRET&&/^[\x21-\x7e]+$/.test(value);
export interface CredentialStore{
  readonly backend:string;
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
    backend:'linux-secret-service',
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
function systemSecretTool(){
  try{
    const path='/usr/bin/secret-tool';
    if(realpathSync(path)!==path)return undefined;
    for(const dir of ['/','/usr','/usr/bin']){
      const info=lstatSync(dir);if(!info.isDirectory()||info.uid!==0||(info.mode&0o022)!==0)return undefined;
    }
    const info=lstatSync(path);
    return info.isFile()&&info.uid===0&&(info.mode&0o022)===0&&(info.mode&0o111)!==0?path:undefined;
  }catch{return undefined;}
}
export function nativeCredentialStore(platform=process.platform,env:NodeJS.ProcessEnv=process.env):CredentialStore|undefined{
  if(platform!=='linux')return undefined;
  const command=systemSecretTool();if(!command)return undefined;
  // Explicit session environment only. No API key, PATH from project, loader
  // overrides, shell, repo cwd, or user-supplied executable/arguments.
  const childEnv:NodeJS.ProcessEnv={PATH:'/usr/bin:/bin',LANG:'C'};
  for(const key of ['HOME','DBUS_SESSION_BUS_ADDRESS','XDG_RUNTIME_DIR','DISPLAY','WAYLAND_DISPLAY','XAUTHORITY'] as const)
    if(env[key]!==undefined)childEnv[key]=env[key];
  return secretServiceStore((args,input,signal)=>new Promise<string>((resolve,reject)=>{
    const child=execFile(command,[...args],{cwd:'/',env:childEnv,encoding:'utf8',timeout:15000,maxBuffer:8192,killSignal:'SIGKILL',signal},(error,stdout)=>{
      if(error)reject(unavailable());else resolve(stdout);
    });
    child.stdin?.on('error',()=>{/* execFile callback owns failure */});
    child.stdin?.end(input);
  }));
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
