import { GearFailure } from './reliability/failure.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { join } from 'node:path';
import { createMcpExtension } from '@earendil-works/pi-coding-agent';
import type { Approval } from './policy.ts';

import type { McpServer } from './connectors/mcp-config.ts';
export { readMcpServer, type McpServer } from './connectors/mcp-config.ts';

export function mcpToolNames(server: McpServer): string[] {
  return server.tools.map(tool => `mcp__${server.name}__${tool}`);
}

/** Call before loading the extension or creating the session. */
export async function approveMcpStart(server: McpServer, cwd: string, approve: Approval): Promise<void> {
  const description = `inicio MCP ${server.name} (cwd=${JSON.stringify(cwd)}): ${JSON.stringify([server.command, ...server.args])}\nHerramientas: ${JSON.stringify(server.tools)}\nEl proceso no está aislado y puede realizar efectos fuera de las herramientas`;
  if (!await approve(description)) throw new GearFailure('approval-denied', 'Inicio MCP no autorizado.');
}

export function controlledMcpExtension(server: McpServer, agentDir: string) {
  return createMcpExtension({
    loadConfig: () => ({ errors: [], servers: [{ name: server.name, source: 'your-gear',
      config: { command: server.command, args: server.args, exposure: 'direct' } }] }),
    logPath: join(agentDir, 'mcp.log'),
  });
}

/** The SDK registers tools asynchronously on session start. No prompt before readiness. */
export async function waitForMcpTools(expected: string[], available: () => string[], timeoutMs = 10000, signal?: AbortSignal): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    if (signal?.aborted) throw new Error('La ejecución fue cancelada.');
    const names = available();
    if (expected.every(name => names.includes(name))) return;
    if (Date.now() >= deadline) throw new GearFailure('connector-unavailable', 'MCP no registró todas las herramientas configuradas.');
    try { await delay(Math.min(50, Math.max(0, deadline - Date.now())), undefined, { signal }); }
    catch (error) {
      if (signal?.aborted) throw new Error('La ejecución fue cancelada.');
      throw error;
    }
  }
}
