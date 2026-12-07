import { withConnectorLifecycle, type ConnectorPhase } from '../connectors/lifecycle.ts';
import type { MemoryProvider } from './provider.ts';
import { readMemoryConfig, type MemoryConfig } from './config.ts';
import { safePreview } from '../verification-evidence.ts';

type MemoryCommand = { kind: 'status'|'list' } | { kind:'search'|'get'; value:string };
export function parseMemoryCommand(args: readonly string[]): MemoryCommand {
  if (args.length === 1 && (args[0] === 'status' || args[0] === 'list')) return {kind:args[0]};
  if (args[0] === 'search' && args.length > 1 && args.slice(1).join(' ').trim()) return {kind:'search',value:args.slice(1).join(' ')};
  if (args[0] === 'get' && args.length === 2 && args[1].trim()) return {kind:'get',value:args[1]};
  throw new Error('Uso: your-gear memory status|list|search CONSULTA|get ID');
}

export async function runMemoryCommand(command: MemoryCommand, options: {
  cwd: string; agentDir: string; interactive: boolean;
  approve: (description:string) => Promise<boolean>;
  connect: (config:MemoryConfig) => Promise<MemoryProvider>;
  signal?: AbortSignal;
  observe?: (phase: ConnectorPhase) => void;
}): Promise<unknown> {
  const check = () => { if (options.signal?.aborted) throw new Error('La ejecución fue cancelada.'); };
  check();
  const config = readMemoryConfig(options.cwd,options.agentDir);
  if (!config) {
    if (command.kind === 'status') return {status:'disabled'};
    throw new Error('Memoria no configurada para este workspace.');
  }
  if (!options.interactive) throw new Error('Memoria requiere terminal interactiva para autorizar el inicio.');
  const accepted = await options.approve('Iniciar proveedor local YTK (sin modelo):\n' + safePreview(config) +
    '\nEl binario puede migrar la base y no está aislado. Este comando no solicita guardados de memoria.');
  check();
  if (!accepted) throw new Error('Inicio de memoria no autorizado.');
  // The approval is for this exact configuration, not later registry edits.
  const assertCurrent=()=>{
    check();const current=readMemoryConfig(options.cwd,options.agentDir);
    if(!current||JSON.stringify(current)!==JSON.stringify(config))throw new Error('La configuración o política de memoria cambió.');
  };
  assertCurrent();
  let provider: MemoryProvider | undefined;
  return withConnectorLifecycle({
    signal: options.signal, observe: options.observe,
    start: async () => { assertCurrent();provider = await options.connect(config); },
    run: async () => {
      assertCurrent();
      if (command.kind === 'status') return {status:'available',provider:'ytk',project:config.project};
      if (command.kind === 'list'){const entries=await provider!.list();assertCurrent();return {entries};}
      if (command.kind === 'search'){const entries=await provider!.search(command.value);assertCurrent();return {entries};}
      if (command.kind === 'get'){const entry=await provider!.get(command.value);assertCurrent();return {entry};}
      throw new Error('Comando de memoria inválido.');
    },
    close: async () => { if (provider) await provider.close(); else return 'uncertain' as const; },
  });
}
