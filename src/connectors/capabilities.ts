import { lstatSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { readRagDevConfig, type RagDevConfig } from '../rag/config.ts';
import { readMemoryConfig, type MemoryConfig } from '../memory/config.ts';
import { parseMcpServer, readMcpRegistry } from './mcp-config.ts';
import { connectorEnabled, memoryEnabled, connectorIdentifier, readConnectorPolicy, type ConnectorPolicy } from './policy.ts';

export type Requirement = 'required' | 'optional';
export type CapabilitySelection =
  | { kind: 'memory'; requirement: Requirement }
  | { kind: 'rag'; requirement: Requirement }
  | { kind: 'mcp'; requirement: Requirement; name?: string }
  | { kind: 'sdd'; requirement: Requirement; script?: string; change?: string };
type Status = 'configured' | 'disabled' | 'not-configured' | 'invalid-policy' | 'invalid-selection' | 'invalid-registration' | 'selection-required';
type Scope = 'workspace-memory' | 'explicit-server-tool-allowlist' | 'workspace-change' | 'synthetic-document-lab';
export type CapabilityResolution = Readonly<{
  kind: CapabilitySelection['kind'];
  requirement: Requirement;
  status: Status;
  outcome: 'eligible' | 'blocked' | 'degraded';
  scope: Scope;
  provenance: 'user-registry' | 'explicit-selection';
  trust: 'unverified';
  checked: 'configuration-only';
  approvalRequired: true;
  toolCount?: number;
}>;
type Location = { cwd: string; agentDir: string };

function result(selection: CapabilitySelection, status: Status, toolCount?: number): CapabilityResolution {
  return {
    kind: selection.kind, requirement: selection.requirement, status,
    outcome: status === 'configured' ? 'eligible' : selection.requirement === 'required' ? 'blocked' : 'degraded',
    scope: selection.kind==='rag'?'synthetic-document-lab':selection.kind === 'memory' ? 'workspace-memory' : selection.kind === 'mcp' ? 'explicit-server-tool-allowlist' : 'workspace-change',
    provenance: selection.kind === 'sdd' ? 'explicit-selection' : 'user-registry',
    trust: 'unverified', checked: 'configuration-only', approvalRequired: true,
    ...(toolCount === undefined ? {} : { toolCount }),
  };
}

function policyFor(location: Location): ConnectorPolicy | undefined {
  try { return readConnectorPolicy(location.agentDir); } catch { return undefined; }
}

/** The private config is for the existing memory adapter only; never serialize it as a diagnostic. */
export function resolveMemoryCapability(location: Location, requirement: Requirement): {
  resolution: CapabilityResolution; config?: MemoryConfig;
} {
  const selection = { kind: 'memory', requirement } as const;
  const policy = policyFor(location);
  if (!policy) return { resolution: result(selection, 'invalid-policy') };
  try {
    if (!memoryEnabled(policy,location.cwd)) return { resolution: result(selection, 'disabled') };
    const config = readMemoryConfig(location.cwd, location.agentDir);
    return config ? { resolution: result(selection, 'configured'), config }
      : { resolution: result(selection, 'not-configured') };
  } catch { return { resolution: result(selection, 'invalid-registration') }; }
}

export function resolveRagCapability(location:Location,requirement:Requirement):{resolution:CapabilityResolution;config?:RagDevConfig}{
  const selection={kind:'rag',requirement} as const;
  const policy=policyFor(location);
  if(!policy)return {resolution:result(selection,'invalid-policy')};
  if(!connectorEnabled(policy,'rag'))return {resolution:result(selection,'disabled')};
  try{
    const config=readRagDevConfig(location.cwd,location.agentDir);
    return config?{resolution:result(selection,'configured'),config}:{resolution:result(selection,'not-configured')};
  }catch{return {resolution:result(selection,'invalid-registration')};}
}

/** Only explicit selections are inspected. No connector starts, no model, no approval.
 * This is a preflight snapshot: adapters must still validate and gate actual operations.
 */
export function resolveCapability(location: Location, selection: CapabilitySelection): CapabilityResolution {
  if (selection.kind === 'rag') return resolveRagCapability(location,selection.requirement).resolution;
  if (selection.kind === 'memory') return resolveMemoryCapability(location, selection.requirement).resolution;
  const policy = policyFor(location);
  if (!policy) return result(selection, 'invalid-policy');
  if (!connectorEnabled(policy, selection.kind, selection.kind === 'mcp' ? selection.name : undefined))
    return result(selection, 'disabled');
  if (selection.kind === 'mcp') {
    if (!selection.name) return result(selection, 'selection-required');
    if (!connectorIdentifier(selection.name)) return result(selection, 'invalid-selection');
    try {
      const registry = readMcpRegistry(location.agentDir);
      if (!registry || !Object.hasOwn(registry, selection.name)) return result(selection, 'not-configured');
      const server = parseMcpServer(registry, selection.name);
      return result(selection, 'configured', server.tools.length);
    } catch { return result(selection, 'invalid-registration'); }
  }
  if (!selection.script || !selection.change) return result(selection, 'selection-required');
  if (!isAbsolute(selection.script) || !/\.js$/i.test(selection.script) ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(selection.change) || selection.change.length > 100 ||
      selection.change === 'archive') return result(selection, 'invalid-selection');
  try {
    // Match the adapter's regular-file requirement; full tree/version validation belongs to OpenSpec.
    if (!lstatSync(selection.script).isFile()) return result(selection, 'invalid-selection');
  } catch { return result(selection, 'invalid-selection'); }
  return result(selection, 'configured');
}

export function requireCapability(location: Location, selection: CapabilitySelection): void {
  if (selection.requirement !== 'required') throw new Error('Se requiere una capacidad obligatoria.');
  const resolution = resolveCapability(location, selection);
  if (resolution.outcome === 'eligible') return;
  if (resolution.status === 'disabled') throw new Error('Conector ' + resolution.kind + ' deshabilitado por connectors.json del usuario.');
  if (resolution.status === 'invalid-policy') throw new Error('connectors.json inválido o no legible.');
  throw new Error('Capacidad requerida ' + resolution.kind + ' no resuelta (' + resolution.status + '). Revisá la configuración y selección.');
}

export function parseCapabilityCheck(args: readonly string[]): CapabilitySelection {
  const optional = args[0] === '--optional';
  const selection = optional ? args.slice(1) : args;
  const requirement = optional ? 'optional' : 'required';
  if(selection[0]==='rag'&&selection.length===1)return {kind:'rag',requirement};
  if (selection[0] === 'memory' && selection.length === 1) return { kind: 'memory', requirement };
  if (selection[0] === 'mcp' && selection.length === 2) return { kind: 'mcp', requirement, name: selection[1] };
  if (selection[0] === 'sdd' && selection.length === 3) return { kind: 'sdd', requirement, script: selection[1], change: selection[2] };
  throw new Error('Uso: your-gear connectors check [--optional] memory|rag|mcp NOMBRE|sdd RUTA_JS CHANGE');
}
