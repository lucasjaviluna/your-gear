import {resolveMemoryCapability,resolveRagCapability,type CapabilityResolution} from './capabilities.ts';
import { parseMcpServer, readMcpRegistry } from './mcp-config.ts';
import { connectorEnabled, connectorIdentifier, readConnectorPolicy } from './policy.ts';

type Status = 'disabled' | 'not-configured' | 'configured' | 'invalid' | 'selection-required';
type McpEntry = { name: string; status: Status; toolCount?: number };
const registryStatus=(status:CapabilityResolution['status']):Status=>status==='configured'||status==='disabled'||status==='not-configured'||status==='selection-required'?status:'invalid';

/** Static inventory, not a health check. No commands, arguments, scopes or credentials in output.
 * A malformed connector registration does not hide unrelated capabilities.
 */
export function listConnectors(cwd: string, agentDir: string) {
  const policy = readConnectorPolicy(agentDir);
  let memory: Status = 'disabled';
  if (connectorEnabled(policy,'memory')) {
    memory=registryStatus(resolveMemoryCapability({cwd,agentDir},'optional').resolution.status);
  }
  let mcp: Status = 'disabled';
  const servers: McpEntry[] = [];
  if (connectorEnabled(policy,'mcp')) {
    try {
      const registry = readMcpRegistry(agentDir);
      mcp = registry && Object.keys(registry).length ? 'configured' : 'not-configured';
      for (const name of Object.keys(registry ?? {}).sort()) {
        if (!connectorIdentifier(name)) { mcp = 'invalid'; continue; }
        if (!connectorEnabled(policy,'mcp',name)) { servers.push({ name,status:'disabled' }); continue; }
        try {
          const server = parseMcpServer(registry!,name);
          servers.push({ name,status:'configured',toolCount:server.tools.length });
        } catch { servers.push({ name,status:'invalid' }); mcp = 'invalid'; }
      }
    } catch { mcp = 'invalid'; }
  }
  let rag:Status='disabled';
  if(connectorEnabled(policy,'rag')){
    rag=registryStatus(resolveRagCapability({cwd,agentDir},'optional').resolution.status);
  }
  const sdd: Status = connectorEnabled(policy,'sdd') ? 'selection-required' : 'disabled';
  return {
    source: 'user' as const, checked: 'configuration-only' as const,
    memory: { provider: 'ytk' as const, status: memory, scope: 'workspace' as const },
    mcp: { status: mcp, servers },
    rag:{provider:'rag-platform-dev' as const,status:rag,scope:'synthetic-document-lab' as const},
    sdd: { provider: 'openspec' as const, status: sdd },
  };
}
