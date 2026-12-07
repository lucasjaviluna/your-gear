import { GearFailure } from './reliability/failure.ts';
import {readConfigSnapshot} from './configuration/file.ts';
import { join } from 'node:path';
import {resolveAuthPreference,assertAuthProvider,type AuthPreference} from './configuration/authentication.ts';

export const USAGE = 'Uso: your-gear [--persist|--continue] [--skill ruta/SKILL.md] [--mcp servidor] "tu instrucción" | your-gear --auto [--context archivo] [--verify-test archivo] [--openspec-script RUTA_JS --change CHANGE --write-file archivo] -- "tu tarea" | your-gear --analyze-only "tu tarea" | your-gear --review-route "tu tarea" | your-gear --plan [--context-budget BYTES] [--context-only] [--recall CONSULTA|--bootstrap|--rag-dev CONSULTA] [--context archivo] "tu tarea" | your-gear --run-task [--record] [--memory] [--context-budget BYTES] [--context-only] [--recall CONSULTA|--bootstrap|--rag-dev CONSULTA] [--context archivo] --verify-test archivo [--verify-test otro] "tu tarea" | your-gear --recover | your-gear --recover ID [--memory] [--context archivo] --verify-test archivo [--verify-test otro] ["trabajo pendiente"] | your-gear openspec inspect RUTA_JS CHANGE | your-gear openspec review RUTA_JS CHANGE ARCHIVOS... | your-gear openspec plan RUTA_JS CHANGE ARCHIVOS... | your-gear openspec run RUTA_JS CHANGE --context archivo --write-file archivo --verify-test test.cjs --request "objetivo" | your-gear connectors list | your-gear connectors check [--optional] memory|rag|mcp NOMBRE|sdd RUTA_JS CHANGE | your-gear connectors probe [--optional] memory|rag|mcp NOMBRE|sdd RUTA_JS CHANGE | your-gear memory status|list|search CONSULTA|get ID | your-gear memory capture decision|discovery|pattern|preference TITULO CONTENIDO | your-gear workflows | your-gear workflow ID | your-gear workflow reconcile ID [--context archivo] | your-gear telemetry inspect ARCHIVO | your-gear telemetry list [--days N] | your-gear telemetry show RUN_ID | your-gear telemetry report [--days N] | your-gear telemetry prune --days N | your-gear telemetry export json|otlp [--days N] [--endpoint URL] | your-gear tui [--preview|--auto|--plan|--run-task] [--context ARCHIVO] [--verify-test ARCHIVO] | your-gear setup [--preview|--automatic|--model MODEL_ID] | your-gear doctor [--models|--api-catalog] [--json] | your-gear component install|register|probe ytk-memory | your-gear config show | your-gear config schema | your-gear config project model|provider|role-provider ... | your-gear config portable export|preview|import | your-gear config runtime KEY VALUE|--inherit | your-gear config retry-window BASE CAP | your-gear config model ROLE MODEL_ID|--inherit | your-gear config provider PROVIDER|--inherit | your-gear config role-provider ROLE PROVIDER|--inherit | your-gear config auth pi-subscription|api-key|--inherit [PROVIDER] | your-gear config credential check|set|remove [PROVIDER] | your-gear config connector KIND on|off|--inherit [MCP_NAME] | your-gear config connector memory on|off|--inherit --workspace | your-gear workspace status | your-gear auth status | your-gear models | your-gear --help | your-gear --version';

import type {AuthMode} from './configuration/authentication.ts';
export type {AuthMode} from './configuration/authentication.ts';
export type Configuration = {
  prompt: string;
  provider: string;
  modelId?: string;
  authMode: AuthMode;
  apiKey?: string;
};

/**
 * Subscription is the default. API-key usage must be deliberately enabled;
 * don't silently fall back to a paid API when subscription auth is missing.
 */
export type AgentSettings = { provider?: string; model?: string };
export type FileSettings = { provider?: string; model?: string; agents?: { classifier?: AgentSettings; planner?: AgentSettings; executor?: AgentSettings; verifier?: AgentSettings } };

export const modelRoles=['default','classifier','planner','executor','verifier'] as const;
export type ModelRole=typeof modelRoles[number];
export const roleModelEnv=(role:ModelRole)=>role==='default'?undefined:('YOUR_GEAR_'+role.toUpperCase()+'_MODEL');
export type PreferenceSource='environment-role'|'environment'|'project-role'|'user-role'|'project'|'user'|'default';
type Preference<T>={value:T;source:PreferenceSource};
export function resolveModelPreference(role:ModelRole,env:NodeJS.ProcessEnv,user:FileSettings={},project:FileSettings={}):Preference<string|undefined>{
  const roleEnv=roleModelEnv(role);
  const candidates:[string|undefined,PreferenceSource][]=[
    [roleEnv?env[roleEnv]:undefined,'environment-role'],[env.YOUR_GEAR_MODEL,'environment'],
    [role==='default'?undefined:project.agents?.[role]?.model,'project-role'],
    [role==='default'?undefined:user.agents?.[role]?.model,'user-role'],
    [project.model,'project'],[user.model,'user'],
  ];
  for(const [raw,source] of candidates){const value=raw?.trim();if(value)return {value,source};}
  return {value:undefined,source:'default'};
}
export function resolveProviderPreference(env:NodeJS.ProcessEnv,user:FileSettings={},project:FileSettings={}):Preference<string>{
  const candidates:[string|undefined,PreferenceSource][]=[[env.YOUR_GEAR_PROVIDER,'environment'],[project.provider,'project'],[user.provider,'user']];
  for(const [raw,source] of candidates){const value=raw?.trim();if(value)return {value,source};}
  return {value:'openai',source:'default'};
}

/** A role provider is a constraint on the single authenticated provider, not a route to another account. */
export function resolveRoleProviderRestriction(role:ModelRole,user:FileSettings={},project:FileSettings={}):Preference<string|undefined>{
  if(role!=='default'){
    const p=project.agents?.[role]?.provider?.trim();if(p)return {value:p,source:'project-role'};
    const u=user.agents?.[role]?.provider?.trim();if(u)return {value:u,source:'user-role'};
  }
  return {value:undefined,source:'default'};
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readAgentSettings(value: unknown, path: string): NonNullable<FileSettings['agents']> {
  const invalid = () => new GearFailure('invalid-configuration', `Opción de configuración inválida: agents (${path})`);
  if (!object(value) || !Object.keys(value).length) throw invalid();
  const agents: NonNullable<FileSettings['agents']> = {};
  for (const [role, entry] of Object.entries(value)) {
    if ((role !== 'classifier' && role !== 'planner' && role !== 'executor' && role !== 'verifier') || !object(entry) ||
      Object.keys(entry).some(key => key !== 'provider' && key !== 'model') ||
      !Object.values(entry).every(field => typeof field === 'string' && field.trim())) throw invalid();
    agents[role] = entry as AgentSettings;
  }
  return agents;
}

export function parseFileSettings(raw:string,path:string):FileSettings {
  let value:unknown;
  try{value=JSON.parse(raw);}catch{throw new GearFailure('invalid-configuration', 'Configuración JSON inválida: '+path);}
  if(!object(value))throw new GearFailure('invalid-configuration','Configuración inválida: '+path);
  const result:FileSettings={};
  for(const [key,entry] of Object.entries(value)){
    if(key==='agents'){result.agents=readAgentSettings(entry,path);continue;}
    if((key!=='provider'&&key!=='model')||typeof entry!=='string'||!entry.trim())
      throw new GearFailure('invalid-configuration','Opción de configuración inválida: '+key+' ('+path+')');
    result[key]=entry;
  }
  return result;
}
export function mergeSettings(user:FileSettings,project:FileSettings):FileSettings {
  const result={...user,...project};
  const agents:NonNullable<FileSettings['agents']>={};
  for(const role of modelRoles.slice(1) as Exclude<ModelRole,'default'>[]){
    if(user.agents?.[role]||project.agents?.[role])agents[role]={...user.agents?.[role],...project.agents?.[role]};
  }
  if(Object.keys(agents).length)result.agents=agents;
  return result;
}
export function readSettingsSources(cwd:string,agentDir:string){
  const read=(dir:string,user:boolean)=>{
    let raw:string|null;
    try{raw=readConfigSnapshot(dir,'config.json',user).raw;}
    catch{throw new GearFailure('invalid-configuration','No se pudo leer la configuración de '+(user?'usuario':'proyecto')+'.');}
    return {present:raw!==null,settings:raw===null?{}:parseFileSettings(raw,user?'config.json de usuario':'config.json de proyecto')};
  };
  const u=read(agentDir,true),p=read(join(cwd,'.your-gear'),false);
  return {user:u.settings,project:p.settings,userPresent:u.present,projectPresent:p.present,merged:mergeSettings(u.settings,p.settings)};
}
export function readSettings(cwd:string,agentDir:string):FileSettings {
  return readSettingsSources(cwd,agentDir).merged;
}

/** Validate model/auth routing without reading or requiring a credential. Diagnostic only until readConfiguration supplies a key. */
export function readModelConfiguration(args:readonly string[],env:NodeJS.ProcessEnv,settings:FileSettings={},role:ModelRole='default',auth:AuthPreference={schema:1}):Omit<Configuration,'apiKey'> {
  const prompt = args.join(' ').trim();
  if (!prompt || prompt === '--help' || prompt === '-h') {
    throw new GearFailure('invalid-configuration', USAGE);
  }
  const authMode = resolveAuthPreference(env,auth).mode;
  if (authMode !== 'pi-subscription' && authMode !== 'api-key') {
    throw new GearFailure('invalid-configuration', 'YOUR_GEAR_AUTH_MODE debe ser pi-subscription o api-key.');
  }

  const provider = resolveProviderPreference(env,settings).value;
  assertAuthProvider(auth,authMode,provider);
  const restriction=resolveRoleProviderRestriction(role,settings).value;
  if (restriction && restriction !== provider) {
    throw new GearFailure('invalid-configuration', 'El agente debe usar el proveedor de autenticación configurado; no se reutilizan claves entre proveedores.');
  }
  const modelId = resolveModelPreference(role,env,settings).value;
  if (authMode === 'pi-subscription') {
    if (provider !== 'openai') {
      throw new GearFailure('invalid-configuration', 'Por ahora, pi-subscription solo admite OpenAI / Sign in with ChatGPT. Claude OAuth no está autorizado en este harness.');
    }
  }
  return {prompt,provider,modelId,authMode};
}

export function readConfiguration(args:readonly string[],env:NodeJS.ProcessEnv,settings:FileSettings={},role:ModelRole='default',auth:AuthPreference={schema:1},managedKey?:string):Configuration{
  const config=readModelConfiguration(args,env,settings,role,auth);
  if(config.authMode==='pi-subscription')return config;
  const apiKey = env.YOUR_GEAR_API_KEY?.trim() || (auth.mode==='api-key'?managedKey:undefined);
  if (!apiKey) {
    throw new GearFailure('authentication-required', 'Para auth api-key, configurá YOUR_GEAR_API_KEY o una credencial segura vinculada. No compartas ni registres su valor.');
  }
  return {...config,apiKey};
}
