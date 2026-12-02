import { randomUUID } from 'node:crypto';
import { createAgentSession, DefaultResourceLoader, SettingsManager } from '@earendil-works/pi-coding-agent';
import { serializeApprovals } from './approval.ts';
import { createToolCallHandler } from './gate.ts';
import { approveMcpStart, controlledMcpExtension, mcpToolNames, readMcpServer, waitForMcpTools } from './mcp.ts';
import { createResponseOutput } from './response-output.ts';
import { createSessionManager, type SessionMode } from './sessions.ts';
import { resolveSkill } from './skills.ts';
import { createToolTrace, traceApproval, traceSession } from './tool-trace.ts';

type Options = NonNullable<Parameters<typeof createAgentSession>[0]>;

export type DirectRequest = Readonly<{
  id: string;
  route: 'direct';
  prompt: string;
  mode: SessionMode;
  skillPath?: string;
  mcpName?: string;
}>;

export type DirectRequestResult =
  | { requestId: string; route: 'direct'; status: 'completed' }
  | { requestId: string; route: 'direct'; status: 'failed' | 'cancelled'; error: unknown };

type DirectPorts = {
  interactive: boolean;
  signal: AbortSignal;
  approve: (description: string) => Promise<boolean>;
  output: (text: string) => void;
  diagnostic: (text: string) => void;
};

type RuntimeOptions = Pick<Options, 'modelRuntime' | 'model'> & { cwd: string; agentDir: string };

export function createDirectRequest(input: Omit<DirectRequest, 'id' | 'route'>): DirectRequest {
  if (!input.prompt.trim()) throw new Error('La solicitud no puede estar vacía.');
  return Object.freeze({ prompt: input.prompt, mode: input.mode,
    ...(input.skillPath ? { skillPath: input.skillPath } : {}),
    ...(input.mcpName ? { mcpName: input.mcpName } : {}),
    id: randomUUID(), route: 'direct' });
}

/** Application boundary for the existing direct route. The host owns UI and cancellation.
 * Completion describes the response, not acceptance of a task or rollback of effects.
 */
export async function runDirectRequest(request: DirectRequest, options: RuntimeOptions, ports: DirectPorts): Promise<DirectRequestResult> {
  const identity = { requestId: request.id, route: request.route } as const;
  try {
    if (ports.signal.aborted) throw new Error('La ejecución fue cancelada.');
    if (request.mcpName && !ports.interactive) throw new Error('MCP requiere una terminal interactiva para autorizar el inicio.');
    await executeDirect(request, options, ports);
    return { ...identity, status: 'completed' };
  } catch (error) {
    return { ...identity, status: ports.signal.aborted ? 'cancelled' : 'failed', error };
  }
}

async function executeDirect(request: DirectRequest, options: RuntimeOptions, ports: DirectPorts): Promise<void> {
  const { cwd, agentDir, modelRuntime, model } = options;
  const { signal } = ports;
  const skillPath = request.skillPath ? resolveSkill(cwd, request.skillPath) : undefined;
  const checkCancelled = () => { if (signal.aborted) throw new Error('La ejecución fue cancelada.'); };
  checkCancelled();
  const approve = traceApproval(serializeApprovals(
    description => ports.interactive ? ports.approve(description) : Promise.resolve(false), signal,
  ), text => ports.diagnostic(text));
  const mcpServer = request.mcpName ? readMcpServer(agentDir, request.mcpName) : undefined;
  if (mcpServer) {
    try { await approveMcpStart(mcpServer, cwd, approve); }
    catch (error) { checkCancelled(); throw error; }
  }
  checkCancelled();
  const mcpTools = mcpServer ? mcpToolNames(mcpServer) : [];
  const tools = ['read', 'write', 'edit', 'bash', ...mcpTools];
  const settingsManager = SettingsManager.inMemory({ defaultTools: tools });
  const authorize = createToolCallHandler(cwd, approve, mcpTools, signal);
  const loader = new DefaultResourceLoader({
    cwd, agentDir, settingsManager,
    noExtensions: true, noSkills: true, noPromptTemplates: true,
    noThemes: true, noContextFiles: true, additionalSkillPaths: skillPath ? [skillPath] : [],
    extensionFactories: [...(mcpServer ? [controlledMcpExtension(mcpServer, agentDir)] : []), (pi) => { pi.on('tool_call', async (event) => {
      const result = await authorize(event);
      if (result?.block) ports.diagnostic(`Your Gear: herramienta ${event.toolName} bloqueada: ${result.reason}\n`);
      return result;
    }); }],
  });
  await loader.reload();
  if (skillPath && (loader.getSkills().skills.length !== 1 || loader.getSkills().diagnostics.some(item => item.type === 'error'))) {
    throw new Error('No se pudo cargar la skill seleccionada. Revisá su formato.');
  }
  const sessionManager = await createSessionManager(cwd, agentDir, request.mode);
  checkCancelled();
  const { session, extensionsResult } = await createAgentSession({
    cwd, agentDir, modelRuntime, model, settingsManager,
    sessionManager,
    resourceLoader: loader, tools,
  });
  traceSession(request.mode, text => ports.diagnostic(text));
  const output = createResponseOutput((text) => ports.output(text));
  const traceTool = createToolTrace((text) => ports.diagnostic(text), mcpTools);
  const unsubscribe = session.subscribe((event) => {
    output.onEvent(event);
    if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end') traceTool(event);
  });
  const onAbort = () => { void session.abort().catch(() => ports.diagnostic('Your Gear: no se pudo cancelar la sesión del SDK.\n')); };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    checkCancelled();
    if (extensionsResult.errors.length > 0) {
      throw new Error(`Error cargando extensiones de seguridad (${extensionsResult.errors.length}).`);
    }
    if (mcpServer) {
      await session.bindExtensions({});
      await waitForMcpTools(mcpTools, () => session.agent.state.tools.map(tool => tool.name), 10000, signal);
      ports.diagnostic(`Your Gear: MCP ${mcpServer.name} listo\n`);
    }
    checkCancelled();
    await session.prompt(request.prompt);
    checkCancelled();
    output.finish(session.getLastAssistantText());
  } finally {
    signal.removeEventListener('abort', onAbort);
    unsubscribe();
    try {
      if (mcpServer) await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
    } finally {
      session.dispose();
    }
  }
}
