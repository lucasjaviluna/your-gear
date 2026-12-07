import {observe,type WorkflowObserver} from '../telemetry/workflow-observation.ts';
import { resolveCapability, resolveMemoryCapability, resolveRagCapability, type CapabilitySelection } from './capabilities.ts';
import { readMcpServer, type McpServer } from './mcp-config.ts';
import { requireConnectorEnabled } from './policy.ts';
import { boundedConnector, checkConnectorCancellation, closeOnce, withConnectorLifecycle, type ConnectorPhase } from './lifecycle.ts';
import type { MemoryProvider } from '../memory/provider.ts';
import type { MemoryConfig } from '../memory/config.ts';
import { safePreview } from '../verification-evidence.ts';

type Location = { cwd: string; agentDir: string };
type Ports = {
  interactive: boolean;
  observeWorkflow?:WorkflowObserver;
  signal: AbortSignal;
  approve: (description: string) => Promise<boolean>;
  connectMemory?: (config: MemoryConfig, signal: AbortSignal) => Promise<MemoryProvider>;
  probeMcp?: (server: McpServer, cwd: string, signal: AbortSignal, observe: (phase: ConnectorPhase) => void) => Promise<void>;
  inspectSdd?: (options: Parameters<typeof import('../openspec-inspect.ts').inspectOpenSpec>[0]) => Promise<{ defaultSchema: boolean; structurallyValid: boolean; planningComplete: boolean }>;
};

async function probeMcp(server: McpServer, cwd: string, signal: AbortSignal, observe: (phase: ConnectorPhase) => void): Promise<void> {
  const { McpClient, StdioTransport } = await import('@earendil-works/pi-mcp');
  checkConnectorCancellation(signal);
  const client = new McpClient({ name: 'your-gear', version: '0.0.0' });
  const transport = new StdioTransport({ command: server.command, args: server.args, cwd });
  const deadline = () => AbortSignal.any([signal, AbortSignal.timeout(10000)]);
  await withConnectorLifecycle({
    signal, observe,
    start: async () => {
      await boundedConnector(client.connect(transport), deadline());
      const tools = await boundedConnector(client.listTools(), deadline());
      if (!server.tools.every(name => tools.some(tool => tool.name === name))) throw new Error('Herramientas MCP no disponibles.');
    },
    run: async () => {},
    close: closeOnce(() => client.close()),
  });
}

/** An explicit one-shot diagnostic. No model, no calls to MCP tools, no memory writes.
 * Never treat a probe as a permission or cache its result as current health.
 */
export async function probeCapability(location: Location, selection: CapabilitySelection, ports: Ports) {
  let resolution = resolveCapability(location, selection);
  const phases: ConnectorPhase[] = [];
  const observePhase = (phase: ConnectorPhase) => { phases.push(phase); observe(ports.observeWorkflow,{kind:'connector-phase',connector:selection.kind,phase}); };
  const report = (status: 'available' | 'unavailable' | 'denied' | 'cancelled' | 'not-eligible' | 'interactive-required',
    detail?: { planningComplete: boolean; structurallyValid: boolean; defaultSchema: boolean }) => ({
    resolution, status, outcome: status === 'available' ? 'available' : status === 'cancelled' || selection.requirement === 'required' ? 'blocked' : 'degraded',
    checked: phases.length ? 'one-shot' as const : 'not-started' as const, phases: [...phases], ...(detail ? { detail } : {}),
  });
  if (ports.signal.aborted) return report('cancelled');
  if (resolution.outcome !== 'eligible') return report('not-eligible');
  if (!ports.interactive) return report('interactive-required');
  let denied = false;
  const approve = async (description: string) => {
    checkConnectorCancellation(ports.signal);
    const accepted = await ports.approve(description);
    checkConnectorCancellation(ports.signal);
    if (!accepted) denied = true;
    return accepted;
  };
  try {
    if (selection.kind === 'memory') {
      const { config } = resolveMemoryCapability(location, selection.requirement);
      if (!config) return report('not-eligible');
      if (!await approve('Diagnosticar YTK local sin modelo ni escrituras solicitadas. El binario puede migrar la base; no es sandbox.\n' + safePreview(config))) return report('denied');
      const current = resolveMemoryCapability(location, selection.requirement);
      resolution = current.resolution;
      if (!current.config || JSON.stringify(current.config) !== JSON.stringify(config)) return report('not-eligible');
      const connect = ports.connectMemory ?? (await import('../memory/ytk.ts')).connectYtk;
      let provider: MemoryProvider | undefined;
      await withConnectorLifecycle({
        signal: ports.signal, observe:observePhase,
        start: async () => {
          if(JSON.stringify(resolveMemoryCapability(location,selection.requirement).config)!==JSON.stringify(config))throw new Error('Política de memoria modificada.');
          provider = await connect(config, ports.signal);
        },
        run: async () => {
          const matches=()=>JSON.stringify(resolveMemoryCapability(location,selection.requirement).config)===JSON.stringify(config);
          if(!matches())throw new Error('Política de memoria modificada.');
          await provider!.check();
          if(!matches())throw new Error('Política de memoria modificada.');
        },
        close: async () => { if (provider) await provider.close(); else return 'uncertain' as const; },
      });
    } else if(selection.kind==='rag'){
      const {config}=resolveRagCapability(location,selection.requirement);
      if(!config)return report('not-eligible');
      if(!await approve('Leer /dev/chunks de laboratorio, solo datos sintéticos, sin modelo ni guardados. Identidad fija del servidor, no autenticada.\n'+safePreview(config)))return report('denied');
      const current=resolveRagCapability(location,selection.requirement);resolution=current.resolution;
      if(!current.config||JSON.stringify(current.config)!==JSON.stringify(config))return report('not-eligible');
      const {createRagDevProvider}=await import('../rag/dev-http.ts');
      await withConnectorLifecycle({
        signal:ports.signal,observe:observePhase,start:async()=>{},
        run:async()=>{await createRagDevProvider(config).list(ports.signal);},
        close:async()=>{},
      });
    } else if (selection.kind === 'mcp') {
      const server = readMcpServer(location.agentDir, selection.name!);
      if (!await approve('Diagnosticar MCP local sin modelo ni llamadas a tools. El proceso no está aislado.\n' + safePreview({ server, cwd: location.cwd }))) return report('denied');
      resolution = resolveCapability(location, selection);
      if (resolution.outcome !== 'eligible') return report('not-eligible');
      if (JSON.stringify(readMcpServer(location.agentDir, selection.name!)) !== JSON.stringify(server)) return report('not-eligible');
      await (ports.probeMcp ?? probeMcp)(server, location.cwd, ports.signal, observePhase);
    } else {
      // Reuse inspection's script/tree digest validation and exact approval; no new command runner.
      const inspect = ports.inspectSdd ?? (await import('../openspec-inspect.ts')).inspectOpenSpec;
      const detail = await inspect({
        cwd: location.cwd, script: selection.script!, change: selection.change!, signal: ports.signal, interactive: true,
        approve: async description => {
          if (!await approve(description)) return false;
          requireConnectorEnabled(location.agentDir, 'sdd');
          observePhase('starting');
          return true;
        },
      });
      checkConnectorCancellation(ports.signal);
      // SDD uses short-lived processes, not a reusable connection. Availability requires
      // the supported schema; validity/planning are separate facts about the change.
      observePhase(detail.defaultSchema ? 'ready' : 'failed');
      return report(detail.defaultSchema ? 'available' : 'unavailable', {
        planningComplete: detail.planningComplete, structurallyValid: detail.structurallyValid, defaultSchema: detail.defaultSchema,
      });
    }
    checkConnectorCancellation(ports.signal);
    return report('available');
  } catch {
    if (selection.kind === 'sdd' && phases.includes('starting')) observePhase(ports.signal.aborted ? 'cancelled' : 'failed');
    return report(ports.signal.aborted ? 'cancelled' : denied ? 'denied' : 'unavailable');
  }
}
