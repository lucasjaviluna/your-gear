import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { connectorIdentifier, isRecord, requireConnectorEnabled } from './policy.ts';

export type McpServer = { name: string; command: string; args: string[]; tools: string[] };

/** No SDK import or process launch. Configuration remains exclusively user-owned. */
export function readMcpRegistry(agentDir: string): Record<string, unknown> | undefined {
  let raw: string;
  try { raw = readFileSync(join(agentDir, 'mcp.json'), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new Error('No se pudo leer la configuración MCP del usuario (mcp.json).');
  }
  let registry: unknown;
  try { registry = JSON.parse(raw); }
  catch { throw new Error('No se pudo leer la configuración MCP del usuario (mcp.json).'); }
  if (!isRecord(registry)) throw new Error('Configuración MCP inválida.');
  return registry;
}

export function parseMcpServer(registry: Record<string, unknown>, name: string): McpServer {
  if (!connectorIdentifier(name)) throw new Error('Nombre de servidor MCP inválido.');
  if (!Object.hasOwn(registry,name)) throw new Error('Servidor MCP no registrado.');
  const entry = registry[name];
  if (!isRecord(entry) || Object.keys(entry).some(key => !['command','args','tools'].includes(key)) ||
      typeof entry.command !== 'string' || !isAbsolute(entry.command) ||
      !Array.isArray(entry.args) || !entry.args.every(arg => typeof arg === 'string' && !arg.includes('\0')) ||
      !Array.isArray(entry.tools) || !entry.tools.length || !entry.tools.every(connectorIdentifier) ||
      new Set(entry.tools).size !== entry.tools.length || entry.command.includes('\0')) {
    throw new Error('Configuración MCP inválida: se requiere ejecutable absoluto, args y herramientas explícitas.');
  }
  return { name, command: entry.command, args: [...entry.args], tools: [...entry.tools] };
}

export function readMcpServer(agentDir: string, name: string): McpServer {
  if (!connectorIdentifier(name)) throw new Error('Nombre de servidor MCP inválido.');
  requireConnectorEnabled(agentDir,'mcp',name);
  const registry = readMcpRegistry(agentDir);
  if (!registry) throw new Error('No se pudo leer la configuración MCP del usuario (mcp.json).');
  return parseMcpServer(registry,name);
}
