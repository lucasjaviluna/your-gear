import {composeSystemPrompt,directMemoryInput,selectMemoryOffers} from './capability-composition.ts';
import {recallForPlanning,type RecallSnapshot,assertRecallScope} from './memory/recall.ts';
import {MAX_RECALL_CONTEXT_BYTES} from './context-budget.ts';
import { controlledPiRetrySettings } from './reliability/retry.ts';
import {measureToolAuthorization,observeToolExecution,observe,measureConnector, type WorkflowObserver} from './telemetry/workflow-observation.ts';
import type { SelectedModel } from './telemetry/model-identity.ts';
import type { OperationBudget } from './reliability/operation-budget.ts';
import { createRequest, requestOutcome, type Request, type RequestOutcome } from './request.ts';
import { createAgentSession, DefaultResourceLoader, SettingsManager } from '@earendil-works/pi-coding-agent';
import { serializeApprovals } from './approval.ts';
import { createToolCallHandler } from './gate.ts';
import { approveMcpStart, controlledMcpExtension, mcpToolNames, readMcpServer, waitForMcpTools } from './mcp.ts';
import { closeOnce, withConnectorLifecycle } from './connectors/lifecycle.ts';
import { createResponseOutput } from './response-output.ts';
import { createSessionManager, type SessionMode } from './sessions.ts';
import { resolveSkill } from './skills.ts';
import { createToolTrace, traceApproval, traceSession } from './tool-trace.ts';

type Options = NonNullable<Parameters<typeof createAgentSession>[0]>;

export type DirectRequest = Request<'direct'> & Readonly<{
  mode: SessionMode;
  skillPath?: string;
  mcpName?: string;
}>;

export type DirectRequestResult =
  | RequestOutcome<'direct', 'completed'>
  | (RequestOutcome<'direct', 'failed' | 'cancelled'> & { error: unknown });

type DirectPorts = {
  interactive: boolean;
  signal: AbortSignal;
  budget?: OperationBudget;
  selectedModel?:SelectedModel;
  observeWorkflow?:WorkflowObserver;
  onCleanupUncertain?:()=>void;
  approve: (description: string) => Promise<boolean>;
  output: (text: string) => void;
  diagnostic: (text: string) => void;
};

type RuntimeOptions = Pick<Options, 'modelRuntime' | 'model'> & { cwd: string; agentDir: string };

export function createDirectRequest(input: Omit<DirectRequest, 'id' | 'route'>): DirectRequest {
  return Object.freeze({ ...createRequest('direct', input.prompt), mode: input.mode,
    ...(input.skillPath ? { skillPath: input.skillPath } : {}),
    ...(input.mcpName ? { mcpName: input.mcpName } : {}) });
}

/** Application boundary for the existing direct route. The host owns UI and cancellation.
 * Completion describes the response, not acceptance of a task or rollback of effects.
 */
export async function runDirectRequest(request: DirectRequest, options: RuntimeOptions, ports: DirectPorts): Promise<DirectRequestResult> {
  try {
    if (ports.signal.aborted) throw new Error('La ejecución fue cancelada.');
    if (request.mcpName && !ports.interactive) throw new Error('MCP requiere una terminal interactiva para autorizar el inicio.');
    await executeDirect(request, options, ports);
    return requestOutcome(request, 'completed');
  } catch (error) {
    return { ...requestOutcome(request, ports.signal.aborted ? 'cancelled' : 'failed'), error };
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
    checkCancelled();
    if (JSON.stringify(readMcpServer(agentDir, mcpServer.name)) !== JSON.stringify(mcpServer))
      throw new Error('La configuración MCP cambió durante la aprobación.');
  }
  checkCancelled();
  let recall:RecallSnapshot|undefined;
  const location={cwd,agentDir};
  if(request.prompt.length<=20000&&selectMemoryOffers(location,'direct',{interactive:ports.interactive,persisted:request.mode!=='memory'}).bootstrap){
    const result=await measureConnector('memory','bootstrap',()=>recallForPlanning(request.prompt,{
      ...location,signal,bootstrap:true,audience:'direct',maxBytes:MAX_RECALL_CONTEXT_BYTES,
      ask:async description=>await approve(description)?'s':'n',onCleanupUncertain:ports.onCleanupUncertain,
    }),signal,ports.observeWorkflow,r=>r.status);
    if(result.status==='approved')recall=result.snapshot;
    ports.diagnostic('Your Gear direct memory: '+JSON.stringify({status:result.status,...(recall?{count:recall.entries.length,bytes:recall.bytes,digest:recall.digest}:{})})+'\n');
  }
  if(recall)assertRecallScope(location,recall);
  const mcpTools = mcpServer ? mcpToolNames(mcpServer) : [];
  const tools = ['read', 'write', 'edit', 'bash', ...mcpTools];
  const settingsManager = SettingsManager.inMemory({ defaultTools: tools, retry: controlledPiRetrySettings(), cacheWarming:'off' });
  const authorize = createToolCallHandler(cwd, approve, mcpTools, signal);
  const loader = new DefaultResourceLoader({
    cwd, agentDir, settingsManager,
    appendSystemPromptOverride:()=>recall?[composeSystemPrompt('','direct',{recall})]:[],
    systemPromptOverride:()=>undefined,
    noExtensions: true, noSkills: true, noPromptTemplates: true,
    noThemes: true, noContextFiles: true, additionalSkillPaths: skillPath ? [skillPath] : [],
    extensionFactories: [...(mcpServer ? [controlledMcpExtension(mcpServer, agentDir)] : []), (pi) => { pi.on('tool_call', async (event) => {
      const result = await measureToolAuthorization(event.toolName,()=>authorize(event),ports.observeWorkflow,mcpTools);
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
    ports.budget?.observe(event);
    observeToolExecution(event,ports.observeWorkflow,mcpTools);
    output.onEvent(event);
    if (event.type === 'tool_execution_start' || event.type === 'tool_execution_end') traceTool(event);
  });
  const onAbort = () => { void session.abort().catch(() => ports.diagnostic('Your Gear: no se pudo cancelar la sesión del SDK.\n')); };
  signal.addEventListener('abort', onAbort, { once: true });
  let lifecycleOwnsShutdown = false;
  const shutdownMcp = closeOnce(async () => { await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' }); });
  try {
    checkCancelled();
    if (extensionsResult.errors.length > 0) {
      throw new Error(`Error cargando extensiones de seguridad (${extensionsResult.errors.length}).`);
    }
    const prompt = async () => {
      checkCancelled();
      const generate = async () => {
        await session.prompt(directMemoryInput(request.prompt,location,recall));
        checkCancelled();
        output.finish(session.getLastAssistantText());
      };
      if (ports.budget) await ports.budget.run('direct',generate,ports.selectedModel);
      else await generate();
    };
    if (mcpServer) {
      if(JSON.stringify(readMcpServer(agentDir,mcpServer.name))!==JSON.stringify(mcpServer))throw Error('La configuración MCP cambió antes de iniciar.');
      lifecycleOwnsShutdown = true;
      await measureConnector('mcp','direct-session',()=>withConnectorLifecycle({
        signal,
        start: async () => {
          await session.bindExtensions({});
          await waitForMcpTools(mcpTools, () => session.agent.state.tools.map(tool => tool.name), 10000, signal);
          ports.diagnostic(`Your Gear: MCP ${mcpServer.name} listo\n`);
        },
        run: prompt,
        close: shutdownMcp,
        observe: phase => {observe(ports.observeWorkflow,{kind:'connector-phase',connector:'mcp',phase});ports.diagnostic('Your Gear connector: mcp ' + phase + '\n');},
      }),signal,ports.observeWorkflow);
    } else await prompt();
  } finally {
    signal.removeEventListener('abort', onAbort);
    unsubscribe();
    try {
      if (mcpServer && !lifecycleOwnsShutdown) await shutdownMcp();
    } finally {
      session.dispose();
    }
  }
}
