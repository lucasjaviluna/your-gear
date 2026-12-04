import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type ConnectorKind = 'memory' | 'mcp' | 'sdd' | 'rag';
export type ConnectorPolicy = Readonly<{
  schema: 1;
  memory?: boolean;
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
  let raw: string;
  try { raw = readFileSync(join(agentDir, 'connectors.json'), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { schema: 1 };
    throw new Error('No se pudo leer connectors.json del usuario.');
  }
  return parseConnectorPolicy(raw);
}

export function parseConnectorPolicy(raw:string):ConnectorPolicy {
  const invalid = () => new Error('connectors.json inválido: se requiere schema 1 y opciones booleanas conocidas.');
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw invalid(); }
  if (!isRecord(value) || value.schema !== 1 ||
      Object.keys(value).some(key => !['schema','memory','mcp','sdd','rag','mcpServers'].includes(key))) throw invalid();
  for (const key of ['memory','mcp','sdd','rag'] as const) {
    if (Object.hasOwn(value,key) && typeof value[key] !== 'boolean') throw invalid();
  }
  if (Object.hasOwn(value,'mcpServers') && (!isRecord(value.mcpServers) ||
    Object.entries(value.mcpServers).some(([name,enabled]) => !connectorIdentifier(name) || typeof enabled !== 'boolean'))) throw invalid();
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
