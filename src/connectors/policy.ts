import {createHash} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {readConfigSnapshot} from '../configuration/file.ts';

export type ConnectorKind = 'memory' | 'mcp' | 'sdd' | 'rag';
export type ConnectorPolicy = Readonly<{
  schema: 1;
  memory?: boolean;
  memoryBootstrap?: boolean;
  memoryCheckpoints?: boolean;
  memoryWorkspaces?: Readonly<Record<string, boolean>>;
  mcp?: boolean;
  sdd?: boolean;
  rag?: boolean;
  mcpServers?: Readonly<Record<string, boolean>>;
}>;

export const connectorIdentifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z][a-z0-9_]*$/.test(value) && !value.includes('__');

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** User-owned policy can deny access, never define commands or grant approval.
 * Missing file preserves legacy explicit selection. Invalid policy fails closed for connectors.
 */
export function readConnectorPolicy(agentDir: string): ConnectorPolicy {
  let raw:string|null;
  try{raw=readConfigSnapshot(agentDir,'connectors.json').raw;}
  catch{throw new Error('connectors.json inválido o no legible.');}
  return raw===null?{schema:1}:parseConnectorPolicy(raw);
}

export function parseConnectorPolicy(raw:string):ConnectorPolicy {
  const invalid = () => new Error('connectors.json inválido: se requiere schema 1 y opciones booleanas conocidas.');
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw invalid(); }
  if (!isRecord(value) || value.schema !== 1 ||
      Object.keys(value).some(key => !['schema','memory','mcp','sdd','rag','mcpServers','memoryWorkspaces','memoryBootstrap','memoryCheckpoints'].includes(key))) throw invalid();
  for (const key of ['memory','mcp','sdd','rag','memoryBootstrap','memoryCheckpoints'] as const) {
    if (Object.hasOwn(value,key) && typeof value[key] !== 'boolean') throw invalid();
  }
  if (Object.hasOwn(value,'mcpServers') && (!isRecord(value.mcpServers) ||
    Object.entries(value.mcpServers).some(([name,enabled]) => !connectorIdentifier(name) || typeof enabled !== 'boolean'))) throw invalid();
  if (Object.hasOwn(value,'memoryWorkspaces') && (!isRecord(value.memoryWorkspaces) ||
    Object.entries(value.memoryWorkspaces).some(([key,enabled]) => !/^[a-f0-9]{64}$/.test(key) || typeof enabled !== 'boolean'))) throw invalid();
  return value as ConnectorPolicy;
}

export function connectorEnabled(policy: ConnectorPolicy, kind: ConnectorKind, name?: string): boolean {
  if (kind==='rag') return policy.rag===true; // development connector is deny-by-default
  if (policy[kind] === false) return false;
  if (kind === 'mcp' && name && policy.mcpServers && Object.hasOwn(policy.mcpServers,name))
    return policy.mcpServers[name] !== false;
  return true;
}

export function requireConnectorEnabled(agentDir: string, kind: ConnectorKind, name?: string): void {
  if (!connectorEnabled(readConnectorPolicy(agentDir),kind,name))
    throw new Error('Conector ' + kind + ' deshabilitado por connectors.json del usuario.');
}

/** Same canonical workspace identity as the workflow lock. No project file
 * may alter policy; the user file stores only the digest, not workspace paths. */
export function memoryWorkspaceKey(cwd:string):string{
  const root=realpathSync(cwd);
  return createHash('sha256').update(process.platform==='win32'?root.toLowerCase():root).digest('hex');
}
export function memoryWorkspacePolicy(policy:ConnectorPolicy,cwd:string){
  const key=memoryWorkspaceKey(cwd);
  const stored=policy.memoryWorkspaces?.[key]??null;
  return {stored,enabled:policy.memory!==false&&stored!==false,
    source:policy.memory===false?'global-deny' as const:stored===null?'default' as const:'user-workspace' as const};
}
export function memoryEnabled(policy:ConnectorPolicy,cwd:string):boolean{
  return policy.memory!==false&&memoryWorkspacePolicy(policy,cwd).enabled;
}
export function requireMemoryEnabled(agentDir:string,cwd:string):void{
  if(!memoryEnabled(readConnectorPolicy(agentDir),cwd))
    throw new Error('Conector memory deshabilitado por política global o del workspace.');
}
export function editMemoryWorkspace(policy:ConnectorPolicy,cwd:string,flag:'on'|'off'|'--inherit'):ConnectorPolicy{
  const key=memoryWorkspaceKey(cwd),map={...policy.memoryWorkspaces};
  if(flag==='--inherit')delete map[key];else map[key]=flag==='on';
  const {memoryWorkspaces:_,...rest}=policy;
  return Object.keys(map).length?{...rest,memoryWorkspaces:map}:rest;
}

/** Offering an operation is not permission to execute it. Defaults manual.
 * A deny or malformed policy cannot be overridden by assistance preferences. */
export function memoryOffers(agentDir:string,cwd:string){
  try{
    const policy=readConnectorPolicy(agentDir);
    const enabled=memoryEnabled(policy,cwd);
    return {bootstrap:enabled&&policy.memoryBootstrap===true,checkpoints:enabled&&policy.memoryCheckpoints===true};
  }catch{return {bootstrap:false,checkpoints:false};}
}
