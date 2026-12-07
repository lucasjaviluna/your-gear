import {readConfigSnapshot} from './file.ts';
import {GearFailure} from '../reliability/failure.ts';

export type AuthMode='pi-subscription'|'api-key';
export type AuthPreference={schema:1;mode?:'pi-subscription'}|{schema:1;mode:'api-key';provider:string};
export type AuthSource='environment'|'user'|'default';
const invalid=()=>new GearFailure('invalid-configuration','authentication.json inválido o inseguro. Revisá la preferencia de autenticación del usuario.');
export function validAuthProvider(value:unknown):value is string{
  return typeof value==='string'&&value.trim()===value&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
}
/** No credentials, project scope or arbitrary SDK configuration in this file. */
export function parseAuthPreference(raw:string):AuthPreference{
  let value:unknown;
  try{value=JSON.parse(raw);}catch{throw invalid();}
  if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();
  const v=value as Record<string,unknown>;
  if(v.schema!==1||Object.keys(v).some(k=>!['schema','mode','provider'].includes(k)))throw invalid();
  if(v.mode==='api-key'&&validAuthProvider(v.provider))return {schema:1,mode:'api-key',provider:v.provider};
  if((v.mode===undefined||v.mode==='pi-subscription')&&!Object.hasOwn(v,'provider'))
    return v.mode===undefined?{schema:1}:{schema:1,mode:'pi-subscription'};
  throw invalid();
}
export function readAuthPreference(agentDir:string):AuthPreference{
  try{const raw=readConfigSnapshot(agentDir,'authentication.json').raw;return raw===null?{schema:1}:parseAuthPreference(raw);}
  catch{throw invalid();}
}
export function resolveAuthPreference(env:NodeJS.ProcessEnv,preference:AuthPreference={schema:1}){
  const override=env.YOUR_GEAR_AUTH_MODE?.trim();
  const raw=override||preference.mode||'pi-subscription';
  const mode:AuthMode|'invalid'=raw==='pi-subscription'||raw==='api-key'?raw:'invalid';
  const source:AuthSource=override?'environment':preference.mode?'user':'default';
  return {mode,source,stored:preference.mode??null,boundProvider:preference.mode==='api-key'?preference.provider:null,
    apiKeyConfigured:mode==='api-key'&&!!env.YOUR_GEAR_API_KEY?.trim()};
}
/** Explicit legacy environment-only selection remains supported. If a saved
 * API binding exists, even an environment override cannot redirect its key
 * to another provider: change the binding through explicit user approval. */
export function assertAuthProvider(preference:AuthPreference,mode:AuthMode,provider:string){
  if(mode==='api-key'&&preference.mode==='api-key'&&provider!==preference.provider)
    throw new GearFailure('invalid-configuration','El proveedor efectivo no coincide con el proveedor API autorizado. Revisá Config / Autenticación y el proveedor efectivo.');
}
