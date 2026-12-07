import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { type ApplicationPorts, type ApplicationResult, observeApplication } from './application-ports.ts';
import { readConfiguration, readSettings, resolveProviderPreference, USAGE } from './config.ts';
import {readAuthPreference,type AuthPreference} from './configuration/authentication.ts';
import {managedApiKey,nativeCredentialStore} from './configuration/credential-store.ts';
import {resolveRuntime} from './configuration/service.ts';
import { analysisPrompt } from './assessment.ts';
import type { AutoHandoff } from './auto-request.ts';
import { approveContext, collectContext, collectContextSelection, parsePlanningArgs } from './context-engine.ts';
import { DEFAULT_CONTEXT_POLICY, parseContextPolicyArgs, recallBudget } from './context-budget.ts';
import { parseTaskArgs, runSelectedTest, type TestEvidence } from './verification-evidence.ts';
import { type VerificationResult } from './verification.ts';
import { createWorkflowJournal, inspectWorkflow, listWorkflows, type WorkflowJournal } from './workflow-journal.ts';
import { prepareRecovery, assertRecoverySource, recoveryRequest } from './workflow-recovery.ts';
import type { WorkflowMemory } from './memory/workflow-memory.ts';
import {selectMemoryOffers,composeSystemPrompt} from './capability-composition.ts';
import { parseRecallArgs, recallForPlanning, assertRecallScope, type RecallSnapshot } from './memory/recall.ts';
import { parseRagArgs,documentsForPlanning,assertDocumentScope,type DocumentSnapshot } from './rag/context.ts';
import { selectModel,availableSubscriptionModels } from './model-selection.ts';
import {developerCommand,runDeveloperCommand} from './developer/commands.ts';
import { describeFailure, failureExitCode, formatFailure, GearFailure } from './reliability/failure.ts';
import type { ReasoningOperation } from './reliability/retry.ts';
import { createOperationBudget, readOperationLimits, type OperationBudget } from './reliability/operation-budget.ts';
import { readDeadlineMs, startDeadline } from './reliability/deadline.ts';
import { acquireWorkspaceLock, workspaceLockStatus, type WorkspaceLock } from './reliability/workspace-lock.ts';
import { effectBaseline, inspectReconciliation } from './reliability/reconciliation.ts';
import { redactError } from './response-output.ts';
import { createRequestLifecycle, resolveRequestStatus, type RequestLifecycle } from './request-lifecycle.ts';
import { createRequest, requestOutcome, formatRequestOutcome, taskRouteStatus, workflowOutcomeStatus, type RequestIdentity, type RequestStatus } from './request.ts';

import {measureGate,measureConnector,observe,type WorkflowObserver} from './telemetry/workflow-observation.ts';
import {selectedModelIdentity} from './telemetry/model-identity.ts';
import type { createTelemetryStorage } from './telemetry/storage.ts';
import {binary,testSummary,type GateSpec,type Presentation} from './presentation.ts';
import { createTelemetry,invocationKind,TELEMETRY_PREFIX,type Telemetry } from './telemetry/events.ts';
import type { FailureCode } from './reliability/failure.ts';

type CliState = { ports:ApplicationPorts; exitCode:number; runtimeEnv:NodeJS.ProcessEnv; managedSecrets:Set<string>; telemetry?:Telemetry; telemetryStorage?:ReturnType<typeof createTelemetryStorage>; lock?: WorkspaceLock; journalUncertain?: boolean; budget?: OperationBudget; journal?: WorkflowJournal; memory?: WorkflowMemory; request?: RequestIdentity; status?: RequestStatus; lifecycle?: RequestLifecycle };

async function resolveManagedKey(state:CliState,auth:AuthPreference,settings:import('./config.ts').FileSettings,signal:AbortSignal){
  const key=await managedApiKey(auth,process.env,resolveProviderPreference(process.env,settings).value,signal,nativeCredentialStore());
  if(key)state.managedSecrets.add(key);
  return key;
}
function ensureWorkspace(state:CliState,signal:AbortSignal){
  if(signal.aborted)throw new GearFailure('cancelled','La ejecución fue cancelada.');
  state.lock??=acquireWorkspaceLock(process.cwd(),join(homedir(),'.your-gear'),signal);
}

function beginRequest(state: CliState, request: RequestIdentity, signal:AbortSignal): void {
  if (state.request) throw new Error('La solicitud ya tiene identidad.');
  state.request = { id: request.id, route: request.route };
  state.ports.diagnostic(`Your Gear request: ${request.id}\n`);
  state.telemetry?.linkRequest(state.request);
  state.lifecycle = createRequestLifecycle(state.request, text => { state.ports.diagnostic(text); },phase=>state.telemetry?.phase(phase));
  ensureWorkspace(state,signal);
}

function reason<T>(state:CliState,operation:ReasoningOperation,action:()=>Promise<T>):Promise<T>{
  return state.budget ? state.budget.retry(operation,action) : action();
}

async function main(controller: AbortController, state: CliState, args: readonly string[], handoff?: AutoHandoff): Promise<void> {
  const ports=state.ports;
  const executorText=(text:string)=>{for(const secret of state.managedSecrets)text=text.replaceAll(secret,'[REDACTED]');observeApplication(ports.observe,{kind:'agent-text',role:'executor',text});};
  const present=(data:Presentation)=>{if(ports.observe)try{observeApplication(ports.observe,{kind:'presentation',data:structuredClone(data)});}catch{/* presentation only */}};
  const observer:WorkflowObserver|undefined=state.telemetry?event=>state.telemetry?.workflow(event):undefined;
  const approve=(description:string,spec:GateSpec=binary('generic'))=>measureGate('approval',()=>ports.approve(description,controller.signal,()=>controller.abort(),spec),controller.signal,observer);
  const sddRecall=async(cwd:string,agentDir:string,request:string,context:import('./context-engine.ts').ContextSnapshot):Promise<RecallSnapshot|undefined>=>{
    if(!selectMemoryOffers({cwd,agentDir},'sdd',{interactive:Boolean(ports.inputTTY&&ports.outputTTY&&ports.diagnosticTTY)}).bootstrap)return undefined;
    const recalled=await measureConnector('memory','bootstrap',()=>recallForPlanning(request,{cwd,agentDir,signal:controller.signal,bootstrap:true,maxBytes:recallBudget(DEFAULT_CONTEXT_POLICY,context.bytes),
      ask:async(description,spec)=>await approve(description,spec)?'s':'n',
      onCleanupUncertain:()=>{state.journalUncertain=true;state.lifecycle?.markCleanupFailure();},
    }),controller.signal,observer,r=>r.status);
    const metadata=recalled.status==='approved'?{kind:'memory-recall' as const,status:'approved' as const,count:recalled.snapshot.entries.length,bytes:recalled.snapshot.bytes,digest:recalled.snapshot.digest,scopeDigest:recalled.snapshot.scopeDigest}:{kind:'memory-recall' as const,status:recalled.status};
    state.journal?.record(metadata);
    ports.diagnostic('Your Gear SDD memory recall: '+JSON.stringify(metadata)+'\n');
    return recalled.status==='approved'?recalled.snapshot:undefined;
  };
  if (Number(process.versions.node.split('.')[0]) < 22 ||
      (Number(process.versions.node.split('.')[0]) === 22 && Number(process.versions.node.split('.')[1]) < 19)) {
    throw new Error('Se requiere Node.js >=22.19.0 (requisito de Pi SDK 1.6.0).');
  }

  if (handoff && (controller.signal.aborted || state.request?.id !== handoff.request.id || state.request?.route !== 'auto' || state.journal)) {
    throw new Error('Transferencia auto inválida o cancelada.');
  }
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    ports.output(USAGE + '\n');
    return;
  }
  if (args.length === 1 && args[0] === '--version') {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    ports.output(manifest.version + '\n');
    return;
  }
  if(developerCommand(args)){
    const result=await runDeveloperCommand(args,{
      cwd:process.cwd(),agentDir:join(homedir(),'.your-gear'),env:process.env,
      signal:controller.signal,interactive:Boolean(ports.inputTTY&&ports.outputTTY&&ports.diagnosticTTY),
      approve:description=>ports.approve(description,controller.signal,()=>controller.abort(),binary('preference')),
      ask:description=>ports.askSetup(description,controller.signal,()=>controller.abort()),
      askSecret:ports.askSecret?description=>ports.askSecret!(description,controller.signal,()=>controller.abort()):undefined,
      credentialStore:nativeCredentialStore(),
      onComponentPhase:value=>present({kind:'component-phase',value}),
      catalog:async()=>{const {ModelRuntime}=await import('@earendil-works/pi-coding-agent');return ModelRuntime.create();},
      apiCatalog:async()=>{const {ModelRuntime}=await import('@earendil-works/pi-coding-agent');const agentDir=join(homedir(),'.your-gear');return ModelRuntime.create({authPath:join(agentDir,'auth.json'),modelsPath:join(agentDir,'models.json')});},
    });
    if(args[0]==='component'&&['check-updates','backup','list-backups','restore','update','rollback','migrate-copy','migrate-activate','activate-copy','rollback-data','detach','reattach','uninstall'].includes(args[1]))present({kind:'component-maintenance',value:result.output as import('./components/lifecycle.ts').MaintenanceResult});
    if(args[0]==='component'&&args[1]==='install')present({kind:'component-install',value:result.output as Awaited<ReturnType<typeof import('./components/install.ts').installYtk>>});
    if(args[0]==='component'&&(args[1]==='register'||args[1]==='probe'))present({kind:'component-registration',value:result.output as Extract<import('./presentation.ts').Presentation,{kind:'component-registration'}>['value']});
    if(args[0]==='doctor'&&args.includes('--json'))present({kind:'doctor',value:result.output as import('./developer/doctor.ts').DoctorReport});
    ports.output((result.text?String(result.output):JSON.stringify(result.output,null,2))+'\n');
    state.exitCode=result.exitCode;
    return;
  }
  if(args[0]==='telemetry'){
    const {runTelemetryCommand}=await import('./telemetry/commands.ts');
    const result=await runTelemetryCommand(args.slice(1),{agentDir:join(homedir(),'.your-gear'),signal:controller.signal,
      interactive:Boolean(ports.inputTTY&&ports.outputTTY&&ports.diagnosticTTY),approve:description=>ports.approve(description,controller.signal,()=>controller.abort(),binary('export'))});
    if(args[1]==='report'||args[1]==='show')present({kind:'metrics',value:result.output as import('./telemetry/storage.ts').TelemetryHistory});
    ports.output(JSON.stringify(result.output,null,2)+'\n');
    state.exitCode=result.exitCode;
    return;
  }
  if (args[0] === 'connectors') {
    if (args[1] === 'probe') {
      if(ports.inputTTY && ports.outputTTY && ports.diagnosticTTY)ensureWorkspace(state,controller.signal);
      const { parseCapabilityCheck } = await import('./connectors/capabilities.ts');
      const { probeCapability } = await import('./connectors/probe.ts');
      const { safePreview } = await import('./verification-evidence.ts');
      const selection=parseCapabilityCheck(args.slice(2));
      const result = await measureConnector(selection.kind,'probe',()=>probeCapability({cwd:process.cwd(),agentDir:join(homedir(),'.your-gear')},selection,{
        interactive:Boolean(ports.inputTTY && ports.outputTTY && ports.diagnosticTTY),
        signal:controller.signal, approve,observeWorkflow:observer,
      }),controller.signal,observer,r=>r.status);
      ports.output(safePreview(result) + '\n');
      if (result.status === 'cancelled') state.exitCode = 130;
      else if (result.outcome === 'blocked') state.exitCode = 1;
      return;
    }
    if (args[1] === 'check') {
      const { parseCapabilityCheck, resolveCapability } = await import('./connectors/capabilities.ts');
      const { safePreview } = await import('./verification-evidence.ts');
      const result = resolveCapability({cwd:process.cwd(),agentDir:join(homedir(),'.your-gear')},parseCapabilityCheck(args.slice(2)));
      ports.output(safePreview(result) + '\n');
      if (result.outcome === 'blocked') state.exitCode = 1;
      return;
    }
    if (args.length !== 2 || args[1] !== 'list') throw new Error('Uso: your-gear connectors list | connectors check|probe [--optional] memory|rag|mcp NOMBRE|sdd RUTA_JS CHANGE');
    const { listConnectors } = await import('./connectors/registry.ts');
    const { safePreview } = await import('./verification-evidence.ts');
    ports.output(safePreview(listConnectors(process.cwd(),join(homedir(),'.your-gear'))) + '\n');
    return;
  }
  if (args[0] === 'openspec') {
    const { requireConnectorEnabled } = await import('./connectors/policy.ts');
    requireConnectorEnabled(join(homedir(),'.your-gear'),'sdd');
    // Preserve the CLI's usage/TTY gates before resolving an explicit selection.
    const preflightSdd = async () => {
      const { requireCapability } = await import('./connectors/capabilities.ts');
      requireCapability({cwd:process.cwd(),agentDir:join(homedir(),'.your-gear')},
        {kind:'sdd',requirement:'required',script:args[2],change:args[3]});
    };
    const approveSddProcess = async (description:string) => {
      const accepted=await approve(description,binary('connector'));
      if (accepted) requireConnectorEnabled(join(homedir(),'.your-gear'),'sdd');
      return accepted;
    };
    if (args[1] === 'run') {
      if (!ports.inputTTY || !ports.outputTTY || !ports.diagnosticTTY) throw new Error('La ejecución SDD requiere terminal interactiva.');
      const { parseOpenSpecRunArgs, executeApprovedOpenSpec, refreshSddContext } = await import('./openspec-executor.ts');
      const { planOpenSpec, SDD_PLANNER_SYSTEM_PROMPT } = await import('./openspec-plan.ts');
      const { snapshotOpenSpec } = await import('./openspec-inspect.ts');
      const { safePreview, runSelectedTest } = await import('./verification-evidence.ts');
      const { verifyTask } = await import('./verification.ts');
      const { traceEvidence } = await import('./openspec-trace.ts');
      const { createWorkflowJournal } = await import('./workflow-journal.ts');
      const run = parseOpenSpecRunArgs(args.slice(2));
      await preflightSdd();
      if (handoff && (handoff.decision.route !== 'sdd' || handoff.assessment.recommendedRoute !== 'sdd' || handoff.request.prompt !== run.request)) throw new Error('Transferencia SDD inválida.');
      const sddRequest = handoff?.request ?? createRequest('sdd', run.request);
      if (!handoff) beginRequest(state, sddRequest,controller.signal);
      state.lifecycle?.enter('context-review');
      const cwd=resolve(process.cwd()), agentDir=join(homedir(),'.your-gear');
      const tree=snapshotOpenSpec(cwd,run.change);
      const prefix=`openspec/changes/${run.change}/`;
      const files=[prefix+'proposal.md',prefix+'design.md',prefix+'tasks.md',...tree.specPaths];
      if(new Set([...files,...run.contextFiles,...run.verificationTests]).size>8)
        throw new Error('La selección SDD completa supera el límite de ocho archivos de contexto.');
      state.journal=createWorkflowJournal(cwd,agentDir,sddRequest);
      state.telemetry?.linkWorkflow(state.journal.id);
      ports.diagnostic('Your Gear workflow: ' + state.journal.id + '\n');
      const journal=state.journal;
      journal.transition('classifying'); journal.transition('route-review');
      journal.record({kind:'route',recommended:handoff?.assessment.recommendedRoute ?? 'sdd',decision:'sdd'});
      journal.transition('context-review');
      const approval=approve;
      const ask=async(description:string,spec:GateSpec=binary('generic'))=>{
        const answer=(await approval(description,spec))?'s':'n';
        if(description.startsWith('Revisar código y pruebas seleccionados') && answer==='s') {
          const {collectContext}=await import('./context-engine.ts');
          const reviewed=collectContext(cwd,[...files,...run.contextFiles,...run.verificationTests],controller.signal);
          journal.record({kind:'context',digest:reviewed.digest,files:reviewed.entries.length,approved:true});
        }
        return answer;
      };
      const settings=readSettings(cwd,agentDir),auth=readAuthPreference(agentDir);
      const managedKey=await resolveManagedKey(state,auth,settings,controller.signal);
      const plannerConfig=readConfiguration(['SDD plan'],process.env,settings,'planner',auth,managedKey);
      const runtimeConfig=plannerConfig;
      let modelRuntime:Awaited<ReturnType<typeof import('@earendil-works/pi-coding-agent').ModelRuntime.create>>|undefined;
      const getRuntime=async()=>{
        if(modelRuntime)return modelRuntime;
        const {ModelRuntime}=await import('@earendil-works/pi-coding-agent');
        const runtime=runtimeConfig.authMode==='pi-subscription'?await ModelRuntime.create():await (async()=>{
          mkdirSync(agentDir,{recursive:true,mode:0o700});
          return ModelRuntime.create({authPath:join(agentDir,'auth.json'),modelsPath:join(agentDir,'models.json')});
        })();
        modelRuntime=runtime;
        return runtime;
      };
      // The approved external script is not sandboxed; conservatively flag possible effects.
      journal.record({kind:'external-inspection'});
      state.lifecycle?.markPossibleEffects();
      const result=await planOpenSpec({cwd,script:run.script,change:run.change,files,contextFiles:run.contextFiles,
        verificationTests:run.verificationTests,writePaths:run.writePaths,request:run.request,interactive:true,signal:controller.signal,
        approve:approveSddProcess,observeWorkflow:observer,ask,onPlan:plan=>present({kind:'plan',value:plan}),
        recallForContext:(request,context)=>sddRecall(cwd,agentDir,request,context),assertRecallCurrent:recall=>assertRecallScope({cwd,agentDir},recall),complete:async(message,recall)=>{
          const {createToolFreeSession,runToolFreeSession}=await import('./tool-free-agent.ts');
          journal.transition('planning'); state.lifecycle?.enter('planning');
          const runtime=await getRuntime(), model=await selectModel(plannerConfig,runtime);
          ports.diagnostic(`Your Gear SDD planner: ${model.provider}/${model.id} (${plannerConfig.authMode})\n`);
          return reason(state,'planner',async()=>{
            const session=await createToolFreeSession({cwd,agentDir,modelRuntime:runtime,model},composeSystemPrompt(SDD_PLANNER_SYSTEM_PROMPT,'sdd-planner',{recall}));
            try{if(recall)assertRecallScope({cwd,agentDir},recall);}catch(error){session.dispose();throw error;}
            return runToolFreeSession(session,complete=>complete(message),controller.signal,state.budget,'planner',selectedModelIdentity(model,plannerConfig.authMode));
          });
        }});
      if('plan' in result&&result.plan)present({kind:'plan',value:result.plan});
      if('planDecision' in result&&result.planDecision)present({kind:'plan-decision',value:result.planDecision});
      if(result.status!=='planned'){
        journal.finish(result.status==='cancelled'?'cancelled':'blocked');
        state.status = result.status;
        ports.output(safePreview('recall' in result?(({recall:_,...rest})=>rest)(result):result)+'\n'); state.exitCode=1; return;
      }
      if(!result.trace||!result.traceDecision)throw new Error('Falta trazabilidad SDD aprobada.');
      const trace=result.trace,traceDecision=result.traceDecision;
      const context=refreshSddContext(cwd,result.source,controller.signal);
      journal.transition('plan-review'); state.lifecycle?.enter('plan-review');
      journal.record({kind:'plan',digest:result.plan.digest,version:result.plan.version,criteria:result.plan.acceptanceCriteria.length,decision:'approved'});
      if(selectMemoryOffers({cwd,agentDir},'sdd',{interactive:true}).checkpoints){
        const {openWorkflowMemory}=await import('./memory/workflow-memory.ts');
        state.memory=await measureConnector('memory','workflow-open',()=>openWorkflowMemory({cwd,agentDir,ask,signal:controller.signal,warn:ports.diagnostic,observeWorkflow:observer},journal,result.plan,context.entries.map(e=>e.path)),controller.signal,observer,r=>r?'returned':'degraded');
        await state.memory?.checkpoint('plan','Plan SDD histórico aprobado; no certifica implementación.');
      }
      const executorConfig=readConfiguration(['SDD execution'],process.env,settings,'executor',auth,managedKey);
      state.lifecycle?.enter('execution-review');
      const execution=await executeApprovedOpenSpec({cwd,request:run.request,source:result.source,context,plan:result.plan,
        planDecision:result.planDecision,verificationTests:run.verificationTests,trace,traceDecision,recall:result.recall},{ask,signal:controller.signal,assertRecallCurrent:recall=>assertRecallScope({cwd,agentDir},recall),
        refreshContext:()=>refreshSddContext(cwd,result.source,controller.signal),execute:async(message,writeScope)=>{
          journal.transition('execution-review');
          journal.record({kind:'effect-baseline',files:effectBaseline(context)});
          const runtime=await getRuntime(),model=await selectModel(executorConfig,runtime);
          ports.diagnostic(`Your Gear SDD executor: ${model.provider}/${model.id}\n`);
          journal.transition('executing'); state.lifecycle?.enter('executing');
          const {createExecutorSession,executeWithSession,SDD_EXECUTOR_SYSTEM_PROMPT}=await import('./executor-agent.ts');
          const session=await createExecutorSession({cwd,agentDir,modelRuntime:runtime,model},async description=>{
            const accepted=(await ask('¿Autorizar '+description+'? [s/N] ',binary('tool'))).trim().toLowerCase()==='s';
            journal.record({kind:'tool-approval',approved:accepted}); return accepted;
          },controller.signal,writeScope,SDD_EXECUTOR_SYSTEM_PROMPT,observer);
          try {
            if(result.recall)assertRecallScope({cwd,agentDir},result.recall);
            if(refreshSddContext(cwd,result.source,controller.signal).digest!==context.digest)
              throw new Error('El contexto cambió antes de iniciar el ejecutor SDD.');
          } catch(error) { session.session.dispose(); throw error; }
          return executeWithSession(session,message,controller.signal,state.budget,selectedModelIdentity(model,executorConfig.authMode),observer,executorText);
        }});
      present({kind:'execution',value:execution});
      if(execution.status!=='awaiting-verification'){
        journal.finish(execution.status); state.status = execution.status; ports.output(safePreview({workflowId:journal.id,...execution})+'\n'); state.exitCode=1; return;
      }
      journal.record({kind:'execution',blockedCalls:execution.report.blockedCalls,toolErrors:execution.report.toolErrors});
      await state.memory?.checkpoint('execution','Ejecutor SDD retornó; requiere verificación independiente.');
      journal.transition('verifying'); state.lifecycle?.enter('verifying');
      const tests:TestEvidence[]=[];
      const postExecution=refreshSddContext(cwd,result.source,controller.signal);
      if(!execution.report.blockedCalls&&!execution.report.toolErrors) for(const path of run.verificationTests){
        if(context.entries.find(e=>e.path===path)?.content!==postExecution.entries.find(e=>e.path===path)?.content || refreshSddContext(cwd,result.source,controller.signal).digest!==postExecution.digest){
          tests.push({path,status:'stale',exitCode:null,stdout:'',stderr:'',outputTruncated:false});
          break;
        }
        const evidence=await runSelectedTest(cwd,path,async (description,spec)=>{
          const answer=await ask(description,spec);
          if(refreshSddContext(cwd,result.source,controller.signal).digest!==postExecution.digest)throw new Error('El contexto SDD cambió durante la aprobación de pruebas.');
          journal.record({kind:'verification-gate',gate:'test',approved:answer.trim().toLowerCase()==='s'});
          return answer;
        },controller.signal);
        if(refreshSddContext(cwd,result.source,controller.signal).digest!==postExecution.digest)evidence.status='stale';
        tests.push(evidence);present({kind:'test',value:testSummary(evidence)});
        observe(observer,{kind:'test-result',status:evidence.status});
        journal.record({kind:'test',status:evidence.status,exitCode:evidence.exitCode,outputTruncated:evidence.outputTruncated});
        if(evidence.status!=='exit-zero')break;
      }
      const after=refreshSddContext(cwd,result.source,controller.signal);
      if(after.digest!==postExecution.digest)for(const test of tests)if(test.status==='exit-zero')test.status='stale';
      const requirementEvidence=traceEvidence(trace,traceDecision,result.source,context,after,result.plan,run.verificationTests,tests);
      ports.diagnostic('Your Gear SDD trace: '+JSON.stringify({digest:requirementEvidence.digest,total:requirementEvidence.rows.length,ready:requirementEvidence.rows.filter(r=>r.status==='ready-for-human-review').length})+'\n');
      const verifierConfig=readConfiguration(['SDD verification'],process.env,settings,'verifier',auth,managedKey);
      const verification=await verifyTask({request:run.request,plan:result.plan,report:execution.report,before:context,after,tests,requirementEvidence},{ask,
        signal:controller.signal,refreshDigest:()=>refreshSddContext(cwd,result.source,controller.signal).digest,
        onDecision:(gate,approved)=>journal.record({kind:'verification-gate',gate,approved}),complete:async message=>{
          const runtime=await getRuntime(),model=await selectModel(verifierConfig,runtime);
          ports.diagnostic(`Your Gear SDD verifier: ${model.provider}/${model.id}\n`);
          const {createVerifierSession,verifyWithSession}=await import('./verifier-agent.ts');
          return reason(state,'verifier',async()=>verifyWithSession(await createVerifierSession({cwd,agentDir,modelRuntime:runtime,model}),message,controller.signal,state.budget,selectedModelIdentity(model,verifierConfig.authMode)));
        }});
      present({kind:'verification',value:verification});
      observe(observer,{kind:'verification-result',status:verification.status,supported:verification.criteria.filter(row=>row.status==='supported').length,total:result.plan.acceptanceCriteria.length});
      journal.record({kind:'verification',status:verification.status,supported:verification.criteria.filter(row=>row.status==='supported').length,total:result.plan.acceptanceCriteria.length});
      await state.memory?.checkpoint('verification','Resultado histórico SDD: '+verification.status+'; no certifica el estado actual.');
      journal.finish(verification.status);
      state.status = workflowOutcomeStatus(execution, verification);
      ports.output(safePreview({workflowId:journal.id,source:result.source,plan:result.plan,planDecision:result.planDecision,execution,tests:tests.map(({path,status,exitCode,outputTruncated})=>({path,status,exitCode,outputTruncated})),verification})+'\n');
      if(verification.status!=='accepted')state.exitCode=1;
      return;
    }
    if (args[1] === 'plan' && args.length >= 8) {
      if (!ports.inputTTY || !ports.outputTTY) throw new Error('La planificación SDD requiere terminal interactiva.');
      await preflightSdd();
      const { planOpenSpec, SDD_PLANNER_SYSTEM_PROMPT } = await import('./openspec-plan.ts');
      const { safePreview } = await import('./verification-evidence.ts');
      const cwd = resolve(process.cwd()), agentDir = join(homedir(), '.your-gear');
      ensureWorkspace(state,controller.signal);
      const result = await planOpenSpec({cwd, script:args[2], change:args[3], files:args.slice(4), interactive:true,
        signal:controller.signal, approve:approveSddProcess,observeWorkflow:observer,
        ask:async (description,spec) => (await approve(description,spec)) ? 's' : 'n',
        onPlan:plan=>present({kind:'plan',value:plan}),
        recallForContext:(request,context)=>sddRecall(cwd,agentDir,request,context),assertRecallCurrent:recall=>assertRecallScope({cwd,agentDir},recall),
        complete:async (message,recall) => {
          const settings=readSettings(cwd,agentDir),auth=readAuthPreference(agentDir);
          const key=await resolveManagedKey(state,auth,settings,controller.signal);
          const config = readConfiguration(['plan'], process.env, settings, 'planner',auth,key);
          const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
          const { createToolFreeSession, runToolFreeSession } = await import('./tool-free-agent.ts');
          if (controller.signal.aborted) throw new Error('La ejecución fue cancelada.');
          const modelRuntime = config.authMode === 'pi-subscription' ? await ModelRuntime.create() : await (async () => {
            mkdirSync(agentDir, {recursive:true,mode:0o700});
            return ModelRuntime.create({authPath:join(agentDir,'auth.json'),modelsPath:join(agentDir,'models.json')});
          })();
          const model = await selectModel(config, modelRuntime);
          if (controller.signal.aborted) throw new Error('La ejecución fue cancelada.');
          ports.diagnostic(`Your Gear SDD planner: ${model.provider}/${model.id} (${config.authMode})\n`);
          return reason(state,'planner',async()=>{
            const session = await createToolFreeSession({cwd,agentDir,modelRuntime,model},composeSystemPrompt(SDD_PLANNER_SYSTEM_PROMPT,'sdd-planner',{recall}));
            try{if(recall)assertRecallScope({cwd,agentDir},recall);}catch(error){session.dispose();throw error;}
            return runToolFreeSession(session, complete=>complete(message), controller.signal,state.budget,'planner',selectedModelIdentity(model,config.authMode));
          });
        }});
      const publicResult='recall' in result?(({recall:_,...rest})=>rest)(result):result;
      ports.output(safePreview(publicResult) + '\n');
      if('planDecision' in result&&result.planDecision)present({kind:'plan-decision',value:result.planDecision});
      if (result.status !== 'planned') state.exitCode = 1;
      return;
    }
    if (args[1] === 'review' && args.length >= 8) {
      if (!ports.inputTTY || !ports.outputTTY) throw new Error('La revisión requiere terminal interactiva.');
      await preflightSdd();
      const { reviewOpenSpec } = await import('./openspec-review.ts');
      const { safePreview } = await import('./verification-evidence.ts');
      ensureWorkspace(state,controller.signal);
      const result = await reviewOpenSpec({cwd:process.cwd(), script:args[2], change:args[3], files:args.slice(4), interactive:true,
        signal:controller.signal, approve:approveSddProcess,observeWorkflow:observer,
        ask:async (description,spec) => (await approve(description,spec)) ? 's' : 'n'});
      ports.output(safePreview({status:result.status, ...(result.context ? {paths:result.context.entries.map(e=>e.path), digest:result.context.digest} : {})}) + '\n');
      if (result.status !== 'reviewed') state.exitCode = 1;
      return;
    }
    if (args.length !== 4 || args[1] !== 'inspect') throw new Error('Uso: your-gear openspec inspect RUTA_ABSOLUTA_JS CHANGE | openspec review RUTA_ABSOLUTA_JS CHANGE ARCHIVOS... | openspec plan RUTA_ABSOLUTA_JS CHANGE ARCHIVOS...');
    if (!ports.inputTTY || !ports.outputTTY) throw new Error('La inspección requiere terminal interactiva.');
    await preflightSdd();
    const { inspectOpenSpec } = await import('./openspec-inspect.ts');
    const { safePreview } = await import('./verification-evidence.ts');
    ensureWorkspace(state,controller.signal);
    const result = await inspectOpenSpec({cwd:process.cwd(), script:args[2], change:args[3], interactive:Boolean(ports.inputTTY && ports.outputTTY), signal:controller.signal, approve:approveSddProcess,observeWorkflow:observer});
    ports.output(safePreview(result) + '\n');
    return;
  }
  if(args[0]==='memory'&&args[1]==='capture'){
    const {parseCapture,captureMemory}=await import('./memory/capture.ts');
    if(!ports.inputTTY||!ports.outputTTY||!ports.diagnosticTTY)throw new Error('La captura requiere terminal interactiva.');
    let captureArgs=args.slice(2);
    if(captureArgs.length===1&&captureArgs[0]==='--guided'){
      const {requireCapability}=await import('./connectors/capabilities.ts');
      requireCapability({cwd:process.cwd(),agentDir:join(homedir(),'.your-gear')},{kind:'memory',requirement:'required'});
      const fields=['Tipo de nota: decision, discovery, pattern o preference. Esc cancela.','Título técnico breve (máx. 160 caracteres).','Contenido técnico breve sin secretos (máx. 1800 bytes).'];
      const selected:string[]=[];
      for(const field of fields){const answer=await ports.askSetup(field,controller.signal,()=>controller.abort());if(controller.signal.aborted||!answer.trim()){state.exitCode=1;return;}selected.push(answer);}
      captureArgs=selected;
    }
    const input=parseCapture(captureArgs);
    ensureWorkspace(state,controller.signal);
    const result=await measureConnector('memory','capture',()=>captureMemory(input,{cwd:process.cwd(),agentDir:join(homedir(),'.your-gear'),signal:controller.signal,interactive:true,
      approve,
      onUncertain:()=>{state.journalUncertain=true;observe(observer,{kind:'connector-phase',connector:'memory',phase:'cleanup-uncertain'});},
    }),controller.signal,observer,r=>r.status);
    present({kind:'memory-capture',value:result});
    ports.output(JSON.stringify(result)+'\n');
    if(result.status!=='stored')state.exitCode=1;
    return;
  }
  if (args[0] === 'memory') {
    const { parseMemoryCommand, runMemoryCommand } = await import('./memory/commands.ts');
    const { connectYtk } = await import('./memory/ytk.ts');
    const { safePreview } = await import('./verification-evidence.ts');
    const command=parseMemoryCommand(args.slice(1));
    if(args[1]!=='status' && ports.inputTTY && ports.outputTTY)ensureWorkspace(state,controller.signal);
    const result = await measureConnector('memory','command',()=>runMemoryCommand(command, {
      cwd: process.cwd(), agentDir: join(homedir(), '.your-gear'),
      interactive: Boolean(ports.inputTTY && ports.outputTTY), signal: controller.signal,
      approve,
      connect: config => connectYtk(config, controller.signal),
      observe: phase => { observe(observer,{kind:'connector-phase',connector:'memory',phase});ports.diagnostic('Your Gear connector: memory ' + phase + '\n'); },
    }),controller.signal,observer);
    ports.output(safePreview(result) + '\n');
    return;
  }
  if (args[0]==='workspace') {
    if(args.length!==2||args[1]!=='status')throw new Error('Uso: your-gear workspace status');
    ports.output(JSON.stringify(workspaceLockStatus(process.cwd(),join(homedir(),'.your-gear')),null,2)+'\n');
    return;
  }
  if(args[0]==='workflow'&&args[1]==='reconcile'){
    if(!args[2])throw new Error('Uso: your-gear workflow reconcile ID [--context archivo]');
    const selection=parsePlanningArgs(args.slice(3));
    if(selection.promptArgs.length)throw new Error('Uso: your-gear workflow reconcile ID [--context archivo]');
    const {safePreview}=await import('./verification-evidence.ts');
    const result=inspectReconciliation(process.cwd(),join(homedir(),'.your-gear'),args[2],selection.files,controller.signal);
    present({kind:'reconciliation',value:result});
    ports.output(safePreview(result)+'\n');
    return;
  }
  if (args[0] === 'workflows' && args.length === 1) {
    const rows=listWorkflows(process.cwd(),join(homedir(),'.your-gear'));
    present({kind:'history',value:rows});
    ports.output(JSON.stringify(rows,null,2)+'\n');
    return;
  }
  if (args[0] === 'workflow' && args.length === 2) {
    const record=inspectWorkflow(process.cwd(),join(homedir(),'.your-gear'),args[1]);
    present({kind:'workflow',value:record});
    ports.output(JSON.stringify(record,null,2)+'\n');
    return;
  }
  if (args[0] === 'workflows' || args[0] === 'workflow') throw new Error('Uso: your-gear workflows | your-gear workflow ID');
  const auto = args[0] === '--auto';
  if (handoff && (args[0] !== '--run-task' || handoff.decision.route !== 'task' || handoff.assessment.recommendedRoute !== 'task')) throw new Error('Transferencia task inválida.');
  if (auto && (!ports.inputTTY || !ports.outputTTY || !ports.diagnosticTTY)) {
    throw new Error('La entrada automática requiere terminal interactiva.');
  }
  const recovering = args[0] === '--recover';
  const executing = args[0] === '--run-task' || recovering;
  let taskStart = recovering ? 2 : 1;
  const explicitRecord = !recovering && executing && args[taskStart] === '--record';
  if (explicitRecord) taskStart++;
  const useMemory = executing && args[taskStart] === '--memory';
  if (useMemory) taskStart++;
  const checkpointOffer=executing&&!recovering&&selectMemoryOffers({cwd:process.cwd(),agentDir:join(homedir(),'.your-gear')},'task',{interactive:Boolean(ports.inputTTY&&ports.outputTTY&&ports.diagnosticTTY)}).checkpoints;
  const recording = recovering || explicitRecord || useMemory || checkpointOffer;
  const planning = args[0] === '--plan' || executing;
  const review = auto || args[0] === '--review-route' || planning;
  const classify = args[0] === '--analyze-only' || review;
  if (review && (!ports.inputTTY || !ports.diagnosticTTY)) {
    throw new Error('La revisión de ruta requiere una terminal interactiva.');
  }
  if (recovering && args.length > 1 && (!args[1] || args[1].startsWith('-'))) throw new Error('Uso: your-gear --recover ID --context archivo --verify-test archivo "trabajo pendiente"');
  const supportsContextOptions=!recovering&&(args[0]==='--plan'||args[0]==='--run-task');
  const policyOptions=supportsContextOptions?parseContextPolicyArgs(args.slice(taskStart)):{policy:DEFAULT_CONTEXT_POLICY,rest:args.slice(taskStart),explicit:false};
  const contextPolicy=policyOptions.policy;
  const ragOptions:ReturnType<typeof parseRagArgs>=supportsContextOptions?parseRagArgs(policyOptions.rest):{rest:policyOptions.rest};
  const recallOptions:ReturnType<typeof parseRecallArgs>=supportsContextOptions?parseRecallArgs(ragOptions.rest):{rest:ragOptions.rest};
  if(ragOptions.query&&(recallOptions.query||recallOptions.bootstrap))throw new Error('Seleccioná --rag-dev o memoria técnica, no ambos.');
  const taskArgs = executing ? parseTaskArgs(recallOptions.rest) : undefined;
  const planningArgs = taskArgs ?? (planning ? parsePlanningArgs(recallOptions.rest) : undefined);
  const assisted = recovering && taskArgs?.promptArgs.length === 0;
  const autoInput = auto ? (await import('./auto-request.ts')).parseAutoArgs(args.slice(1)) : undefined;
  let request = autoInput?.prompt ?? (classify && !assisted ? analysisPrompt(planningArgs?.promptArgs ?? args.slice(1)) : undefined);
  const autoRequest = auto && request !== undefined ? createRequest('auto', request) : undefined;
  if (autoRequest) beginRequest(state, autoRequest,controller.signal);
  const ask = (description:string,spec:GateSpec=binary('generic')):Promise<string>=>measureGate('review',()=>ports.ask(description,controller.signal,()=>controller.abort(),spec),controller.signal,observer);

  let assistedDigest: string | undefined;
  const memoryOptions = { observeWorkflow:observer,cwd: process.cwd(), agentDir: join(homedir(), '.your-gear'), ask, signal: controller.signal, warn: (message:string) => ports.diagnostic(message) };
  if(recovering)ensureWorkspace(state,controller.signal);
  if (recovering && args.length === 1) {
    const { listRecoveries } = await import('./memory/workflow-memory.ts');
    const { safePreview } = await import('./verification-evidence.ts');
    ports.output(safePreview(await measureConnector('memory','list-recoveries',()=>listRecoveries(memoryOptions),controller.signal,observer)) + '\n');
    ports.diagnostic('Seleccioná un UUID y ejecutá --recover ID --verify-test archivo. Los registros sin cierre podrían seguir activos.\n');
    return;
  }
  if (executing && !taskArgs?.tests.length) throw new Error('Para ejecutar o recuperar task seleccioná de una a tres pruebas Node existentes mediante --verify-test.');
  if (assisted && taskArgs) {
    const { recoverFromMemory } = await import('./memory/workflow-memory.ts');
    let restored;
    try { restored = await measureConnector('memory','recover',()=>recoverFromMemory(memoryOptions,args[1],taskArgs.files),controller.signal,observer,r=>r?'returned':'rejected'); }
    catch (error) {
      if (controller.signal.aborted) throw error;
      throw new Error('No se pudo recuperar memoria válida. Usá --recover ID --context archivo --verify-test archivo "trabajo pendiente" para recuperación manual.');
    }
    if (!restored) { ports.output(JSON.stringify({status:'cancelled'}) + '\n'); state.exitCode=1; return; }
    request = restored.remaining;
    assistedDigest = restored.parentDigest;
    taskArgs.files = restored.files;
    // Validate actual files before starting the new workflow, not just historical names.
    try { collectContext(process.cwd(), taskArgs.files, controller.signal); }
    catch (error) {
      if (controller.signal.aborted) throw error;
      throw new Error('Las rutas históricas ya no son utilizables. Repetí --recover ID con --context archivo actualizado.');
    }
  }
  const classificationRequest = recovering && request !== undefined ? recoveryRequest(request) : request;
  if (handoff && handoff.request.prompt !== classificationRequest) throw new Error('La solicitud task cambió durante la transferencia.');
  const taskRequest = executing && classificationRequest !== undefined ? (handoff?.request ?? createRequest('task', classificationRequest)) : undefined;
  if (taskRequest && !handoff) beginRequest(state, taskRequest,controller.signal);
  const recovery = recovering && request !== undefined ? await prepareRecovery({
    cwd: process.cwd(), agentDir: join(homedir(), '.your-gear'), id: args[1], remaining: request, files: taskArgs?.files ?? [],
  }, ask, controller.signal) : undefined;
  if (recovering && !recovery) {
    state.status = 'cancelled';
    ports.output(JSON.stringify({ status: 'cancelled' }, null, 2) + '\n');
    state.exitCode = 1;
    return;
  }
  if (assistedDigest && recovery?.parentDigest !== assistedDigest) throw new Error('El registro anterior cambió; revisá la recuperación.');
  if (recording) {
    if (!taskRequest) throw new Error('Falta la identidad de solicitud task.');
    state.journal = createWorkflowJournal(process.cwd(), join(homedir(), '.your-gear'), taskRequest);
    state.telemetry?.linkWorkflow(state.journal.id,recovery?.parentId);
    ports.diagnostic('Your Gear workflow: ' + state.journal.id + '\n');
    if (recovery) {
      state.journal.record({ kind: 'recovery', ...recovery });
      state.lifecycle?.linkRecovery(recovery.parentId);
    }
    state.journal.transition('classifying');
  }
  const journal = state.journal;
  const { parseSessionArgs } = await import('./sessions.ts');
  const showStatus = args.length === 2 && args[0] === 'auth' && args[1] === 'status';
  const listModels = args.length === 1 && args[0] === 'models';
  const sessionArgs = parseSessionArgs(classify ? ['classify'] : args);
  // No MCP server may start without an interactive startup approval.
  // Reject before settings, provider authentication or extension loading.
  if (sessionArgs.mcpName && (!ports.inputTTY || !ports.outputTTY)) {
    throw new Error('MCP requiere una terminal interactiva para autorizar el inicio.');
  }
  const agentDir = join(homedir(), '.your-gear');
  if (sessionArgs.mcpName) {
    const { requireCapability } = await import('./connectors/capabilities.ts');
    requireCapability({cwd:process.cwd(),agentDir}, {kind:'mcp',requirement:'required',name:sessionArgs.mcpName});
  }
  const settings = showStatus || listModels ? undefined : readSettings(process.cwd(), agentDir);
  const auth=showStatus||listModels?undefined:readAuthPreference(agentDir);
  const managedKey=auth&&settings?await resolveManagedKey(state,auth,settings,controller.signal):undefined;
  const config = showStatus || listModels ? undefined : readConfiguration(sessionArgs.promptArgs, process.env, settings, classify ? 'classifier' : 'default',auth,managedKey);
  const plannerConfig = planning ? readConfiguration(['plan'], process.env, settings, 'planner',auth,managedKey) : undefined;
  const executorConfig = executing ? readConfiguration(['execute'], process.env, settings, 'executor',auth,managedKey) : undefined;
  const verifierConfig = executing ? readConfiguration(['verify'], process.env, settings, 'verifier',auth,managedKey) : undefined;
  const directRequest = !classify && config ? (await import('./direct-request.ts')).createDirectRequest({
    prompt: config.prompt, mode: sessionArgs.mode, skillPath: sessionArgs.skillPath, mcpName: sessionArgs.mcpName,
  }) : undefined;
  if (directRequest) beginRequest(state, directRequest,controller.signal);
  else if(config)ensureWorkspace(state,controller.signal);

  const { ModelRuntime } =
    await import('@earendil-works/pi-coding-agent');

  // Subscription mode intentionally uses Pi's own credential store. No token
  // reading, exporting, copying, or OAuth implementation is performed here.
  const modelRuntime = !config || config.authMode === 'pi-subscription'
    ? await ModelRuntime.create()
    : await (async () => {
        mkdirSync(agentDir, { recursive: true, mode: 0o700 });
        return ModelRuntime.create({
          authPath: join(agentDir, 'auth.json'),
          modelsPath: join(agentDir, 'models.json'),
        });
      })();

  if (showStatus) {
    ports.output(modelRuntime.isUsingSubscription('openai')
      ? 'ChatGPT conectado en Pi (proveedor openai, suscripción).\n'
      : 'No se detectó una suscripción ChatGPT activa para openai en Pi. Abrí pi y usá /login → OpenAI → Sign in with ChatGPT.\n');
    return;
  }
  if (listModels) {
    if (!modelRuntime.isUsingSubscription('openai')) {
      throw new Error('Primero iniciá sesión en Pi con /login → OpenAI → Sign in with ChatGPT.');
    }
    const models=await availableSubscriptionModels(modelRuntime);
    if (!models.length) throw new Error('No hay modelos compatibles con Codex disponibles en Pi; actualizá Pi o revisá la sesión de ChatGPT.');
    ports.output(models.map(({ id }) => id).join('\n') + '\n');
    return;
  }

  if (!config) throw new Error('Configuración no encontrada.');
  const model = await selectModel(config, modelRuntime);
  ports.diagnostic(`Your Gear: ${model.provider}/${model.id} (${config.authMode})\n`);

  const cwd = resolve(process.cwd());
  if (autoRequest && autoInput) {
    const { runAutoRequest } = await import('./auto-request.ts');
    const { createClassifierSession, classifyWithSession } = await import('./assessment-agent.ts');
    const result = await runAutoRequest(autoRequest, autoInput, {
      signal: controller.signal, ask: (description,spec) => {
        state.lifecycle?.enter('route-review');
        return ask(description,spec);
      },
      classify: async prompt => {
        state.lifecycle?.enter('classifying');
        const assessment=await reason(state,'classifier',async()=>classifyWithSession(await createClassifierSession({ cwd, agentDir, modelRuntime, model }),prompt,controller.signal,state.budget,selectedModelIdentity(model,config.authMode)));
        present({kind:'assessment',value:assessment});return assessment;
      },
      executeDirect: async directRequest => {
        const { runDirectRequest } = await import('./direct-request.ts');
        const directConfig = readConfiguration([directRequest.prompt], process.env, settings, 'default',auth,managedKey);
        const directModel = await selectModel(directConfig, modelRuntime);
        ports.diagnostic(`Your Gear auto: simple -> direct (${directModel.provider}/${directModel.id})\n`);
        state.lifecycle?.enter('executing');
        const directResult = await runDirectRequest(directRequest, { cwd, agentDir, modelRuntime, model: directModel }, {
          interactive: Boolean(ports.inputTTY && ports.outputTTY && ports.diagnosticTTY), signal: controller.signal, budget:state.budget,selectedModel:selectedModelIdentity(directModel,directConfig.authMode),observeWorkflow:observer,
          approve: description => approve(description,binary('tool')),
          onCleanupUncertain:()=>{state.journalUncertain=true;state.lifecycle?.markCleanupFailure();},
          output: text => { state.lifecycle?.markResponse(text); ports.output(text); },
          diagnostic: text => { ports.diagnostic(text); },
        });
        if (directResult.status !== 'completed') throw directResult.error;
      },
      executeWorkflow: next => main(controller, state, next.args, next),
      onDecision:decision=>present({kind:'route',value:decision}),
    });
    if (result.status === 'dispatched') return;
    state.status = result.status;
    if (result.status !== 'completed') {
      const { safePreview } = await import('./verification-evidence.ts');
      ports.output(safePreview(result) + '\n');
      state.exitCode = 1;
    }
    return;
  }
  if (classificationRequest !== undefined) {
    if (controller.signal.aborted) throw new Error('La ejecución fue cancelada.');
    const { createClassifierSession, classifyWithSession } = await import('./assessment-agent.ts');
    const assessment = handoff?.assessment ?? await (async () => {
      state.lifecycle?.enter('classifying');
      return reason(state,'classifier',async()=>classifyWithSession(await createClassifierSession({ cwd, agentDir, modelRuntime, model }),classificationRequest,controller.signal,state.budget,selectedModelIdentity(model,config.authMode)));
    })();
    present({kind:'assessment',value:assessment});
    if (!review) {
      ports.output(JSON.stringify(assessment, null, 2) + '\n');
      return;
    }
    const { reviewRoute } = await import('./route-review.ts');
    journal?.transition('route-review'); state.lifecycle?.enter('route-review');
    const decision = handoff?.decision ?? await reviewRoute(assessment, ask, controller.signal);
    present({kind:'route',value:decision});
    journal?.record({ kind: 'route', recommended: assessment.recommendedRoute, decision: decision.status === 'selected' ? decision.route : decision.status });
    if (executing && (decision.status !== 'selected' || decision.route !== 'task')) {
      ports.output(JSON.stringify({ workflowId: journal?.id, assessment, decision, execution: { status: 'blocked', reason: 'La ejecución experimental requiere selección explícita de task.' } }, null, 2) + '\n');
      journal?.finish(decision.status === 'cancelled' ? 'cancelled' : 'blocked');
      state.status = taskRouteStatus(decision) ?? 'blocked';
      state.exitCode = 1;
      return;
    }
    if (planning && decision.status === 'selected' && decision.route === 'task' && plannerConfig) {
      if (controller.signal.aborted) throw new Error('La ejecución fue cancelada.');
      journal?.transition('context-review'); state.lifecycle?.enter('context-review');
      const verificationTests = executing ? (taskArgs?.tests ?? []).map(path => collectContext(cwd,[path],controller.signal).entries[0].path) : undefined;
      if (executing && (!verificationTests?.length || new Set(verificationTests).size !== verificationTests.length)) {
        throw new Error('Para ejecutar task, seleccioná de una a tres pruebas Node existentes y distintas mediante --verify-test.');
      }
      const contextFiles = [...new Set([...(planningArgs?.files ?? []),...(verificationTests ?? [])])];
      const selection=collectContextSelection(cwd,contextFiles,controller.signal,contextPolicy);
      const context=selection.snapshot;
      const remainingRecallBytes=recallBudget(contextPolicy,context.bytes);
      const contextSummary = { paths: context.entries.map(entry => entry.path), bytes: context.bytes, digest: context.digest, sources:selection.sources,
        budget:{totalBytes:contextPolicy.totalBytes,remainingRecallBytes,includeDefaults:contextPolicy.includeDefaults},omittedDefaults:selection.omittedDefaults };
      ports.diagnostic('Your Gear context selection: '+JSON.stringify({files:context.entries.length,explicit:selection.sources.filter(s=>s.source==='explicit').length,omittedDefaults:selection.omittedDefaults,localBytes:context.bytes,totalBytes:contextPolicy.totalBytes,remainingRecallBytes})+'\n');
      const contextApproved = await approveContext(context, ask, controller.signal);
      journal?.record({ kind: 'context', digest: context.digest, files: context.entries.length, approved: contextApproved });
      if (!contextApproved) {
        journal?.finish('cancelled');
        if (executing) state.status = 'cancelled';
        ports.output(JSON.stringify({ workflowId: journal?.id, assessment, decision, context: contextSummary, planDecision: { status: 'cancelled' } }, null, 2) + '\n');
        state.exitCode = 1;
        return;
      }
      let recall:RecallSnapshot|undefined;
      let documents:DocumentSnapshot|undefined;
      let recallStatus:import('./context-evaluation.ts').PlanningEvaluation['recallStatus']='baseline';
      const offer=selectMemoryOffers({cwd,agentDir},'task',{interactive:Boolean(ports.inputTTY&&ports.outputTTY&&ports.diagnosticTTY),documentSelected:!!ragOptions.query,explicitRecall:!!(recallOptions.query||recallOptions.bootstrap),planningOnly:!executing});
      const bootstrap=!!recallOptions.bootstrap||offer.bootstrap;
      const usesRecall=!!(recallOptions.query||bootstrap);
      if(usesRecall){
        const recalled=await measureConnector('memory',bootstrap?'bootstrap':'recall',()=>recallForPlanning(recallOptions.query??classificationRequest,{
          bootstrap,maxBytes:remainingRecallBytes,
          ...memoryOptions,
          onQuality:quality=>{ports.diagnostic('Your Gear memory quality: '+JSON.stringify(quality)+'\n');},
          onCleanupUncertain:()=>{state.journalUncertain=true;state.lifecycle?.markCleanupFailure();observe(observer,{kind:'connector-phase',connector:'memory',phase:'cleanup-uncertain'});},
        }),controller.signal,observer,r=>r.status);
        recallStatus=recalled.status;
        if(recalled.status==='approved'){
          recall=recalled.snapshot;
          const metadata={kind:'memory-recall' as const,status:'approved' as const,count:recall.entries.length,bytes:recall.bytes,digest:recall.digest,scopeDigest:recall.scopeDigest};
          journal?.record(metadata);
          ports.diagnostic('Your Gear memory recall: '+JSON.stringify(metadata)+'\n');
        }else{
          journal?.record({kind:'memory-recall',status:recalled.status});
          ports.diagnostic('Your Gear memory recall: '+JSON.stringify({status:recalled.status})+'; continúa sin memoria histórica.\n');
        }
        if(collectContext(cwd,contextFiles,controller.signal,contextPolicy).digest!==context.digest)throw new Error('El contexto local cambió durante recall; repetí la revisión.');
      }
      if(ragOptions.query){
        const result=await measureConnector('rag','document-recall',()=>documentsForPlanning(ragOptions.query!,{
          ...memoryOptions,maxBytes:remainingRecallBytes,
          onSelection:counts=>ports.diagnostic('Your Gear document selection: '+JSON.stringify(counts)+'\n'),
        }),controller.signal,observer,r=>r.status);
        if(result.status==='approved'){
          documents=result.snapshot;
          const metadata={kind:'document-recall' as const,status:'approved' as const,count:documents.entries.length,bytes:documents.bytes,digest:documents.digest,registrationDigest:documents.registrationDigest};
          journal?.record(metadata);
          ports.diagnostic('Your Gear document recall: '+JSON.stringify(metadata)+'\n');
        }else{
          journal?.record({kind:'document-recall',status:result.status});
          ports.diagnostic('Your Gear document recall: '+JSON.stringify({status:result.status})+'; continúa sin documentos.\n');
        }
        if(collectContext(cwd,contextFiles,controller.signal,contextPolicy).digest!==context.digest)throw new Error('El contexto local cambió durante la consulta documental.');
      }
      journal?.transition('planning'); state.lifecycle?.enter('planning');
      const plannerModel = await selectModel(plannerConfig, modelRuntime);
      ports.diagnostic(`Your Gear planner: ${plannerModel.provider}/${plannerModel.id}\n`);
      const { createPlannerSession, planWithSession } = await import('./planner-agent.ts');
      const { reviewPlan, PLANNER_SYSTEM_PROMPT } = await import('./plan.ts');
      const beforePlanning=state.budget?.summary(),planningStarted=performance.now();
      const plan = await reason(state,'planner',async()=>{
        if(recall)assertRecallScope({cwd,agentDir},recall);
        if(documents)assertDocumentScope({cwd,agentDir},documents);
        const session=await createPlannerSession({ cwd, agentDir, modelRuntime, model: plannerModel },recall,documents);
        try{
          if(recall)assertRecallScope({cwd,agentDir},recall);
          if(documents)assertDocumentScope({cwd,agentDir},documents);
          if((usesRecall||ragOptions.query||policyOptions.explicit)&&collectContext(cwd,contextFiles,controller.signal,contextPolicy).digest!==context.digest)throw new Error('El contexto local cambió antes del planner; repetí la revisión.');
        }catch(error){session.dispose();throw error;}
        return planWithSession(session,classificationRequest,assessment,controller.signal,context,verificationTests,state.budget,recall,documents,selectedModelIdentity(plannerModel,plannerConfig.authMode));
      });
      present({kind:'plan',value:plan});
      if(args[0]==='--plan'&&!ragOptions.query&&beforePlanning&&state.budget&&plan.inputDigest){
        try{
        const {planningEvaluation,PLANNING_EVAL_PREFIX}=await import('./context-evaluation.ts');
        const afterPlanning=state.budget.summary();
        const evaluation=planningEvaluation({
          request:classificationRequest,contextDigest:context.digest,assessment,
          environment:{classifier:[model.provider,model.id,config.authMode],planner:[plannerModel.provider,plannerModel.id,plannerConfig.authMode],system:PLANNER_SYSTEM_PROMPT,compositionVersion:1,contextPolicy,
            limits:[state.runtimeEnv.YOUR_GEAR_TIMEOUT_MS??null,afterPlanning.timeoutMs,afterPlanning.maxAttempts,afterPlanning.maxRetries,afterPlanning.retryBaseMs,afterPlanning.retryCapMs,afterPlanning.maxReportedTokens]},
          verificationTests,inputDigest:plan.inputDigest,planDigest:plan.digest,recallStatus,localBytes:context.bytes,
          recallBytes:recall?.bytes??0,criteria:plan.acceptanceCriteria.length,unknowns:plan.unknowns.length,
          before:beforePlanning,after:afterPlanning,elapsedMs:performance.now()-planningStarted,
        });
        ports.diagnostic('\n'+PLANNING_EVAL_PREFIX+JSON.stringify(evaluation)+'\n');
        }catch{ports.diagnostic('Your Gear: no se pudo generar el diagnóstico de evaluación del planner.\n');}
      }
      journal?.transition('plan-review'); state.lifecycle?.enter('plan-review');
      const planDecision = await reviewPlan(plan, ask, controller.signal);
      present({kind:'plan-decision',value:planDecision});
      journal?.record({ kind: 'plan', digest: plan.digest, version: plan.version, criteria: plan.acceptanceCriteria.length, decision: planDecision.status });
      if ((useMemory || (checkpointOffer&&selectMemoryOffers({cwd,agentDir},'task',{interactive:true}).checkpoints)) && journal && planDecision.status === 'approved') {
        const { openWorkflowMemory } = await import('./memory/workflow-memory.ts');
        state.memory = await measureConnector('memory','workflow-open',()=>openWorkflowMemory(memoryOptions,journal,plan,context.entries.map(e=>e.path)),controller.signal,observer,r=>r?'returned':'degraded');
        await state.memory?.checkpoint('plan','Plan histórico aprobado; ninguna implementación confirmada en este checkpoint.');
      }
      if (executing && executorConfig) {
        const { executeApprovedTask } = await import('./task-orchestrator.ts');
        const { createExecutorSession, executeWithSession } = await import('./executor-agent.ts');
        const refreshContext = () => collectContext(cwd, contextFiles, controller.signal,contextPolicy);
        if (recovery) assertRecoverySource(cwd, agentDir, recovery);
        journal?.transition('execution-review'); state.lifecycle?.enter('execution-review');
        journal?.record({kind:'effect-baseline',files:effectBaseline(context)});
        if(recall)assertRecallScope({cwd,agentDir},recall);
        if(documents)assertDocumentScope({cwd,agentDir},documents);
        const execution = await executeApprovedTask({ request: classificationRequest, assessment, decision, context, recall, documents, plan, planDecision }, {
          signal: controller.signal, refreshContext, ask,
          execute: async message => {
            if(recall)assertRecallScope({cwd,agentDir},recall);
            if(documents)assertDocumentScope({cwd,agentDir},documents);
            if (recovery) assertRecoverySource(cwd, agentDir, recovery);
            journal?.transition('executing'); state.lifecycle?.enter('executing');
            const executorModel = await selectModel(executorConfig, modelRuntime);
            ports.diagnostic(`Your Gear executor: ${executorModel.provider}/${executorModel.id}\n`);
            const executor = await createExecutorSession({ cwd, agentDir, modelRuntime, model: executorModel },
              async description => {
                const approved = (await ask('¿Autorizar ' + description + '? [s/N] ',binary('tool'))).trim().toLowerCase() === 's';
                if (approved && recovery) assertRecoverySource(cwd, agentDir, recovery);
                journal?.record({ kind: 'tool-approval', approved });
                return approved;
              },
              controller.signal,undefined,undefined,observer);
            try {
              if(recall)assertRecallScope({cwd,agentDir},recall);
              if(documents)assertDocumentScope({cwd,agentDir},documents);
              if (recovery) assertRecoverySource(cwd, agentDir, recovery);
              if (refreshContext().digest !== context.digest) throw new Error('El contexto cambió antes de ejecutar.');
              if (controller.signal.aborted) throw new Error('La ejecución fue cancelada.');
            } catch (error) {
              executor.session.dispose();
              throw error;
            }
            return executeWithSession(executor, message, controller.signal,state.budget,selectedModelIdentity(executorModel,executorConfig.authMode),observer,executorText);
          },
        });
        present({kind:'execution',value:execution});
        const tests: TestEvidence[] = [];
        let verification: VerificationResult | undefined;
        if (execution.status === 'awaiting-verification' && verifierConfig) {
          journal?.record({ kind: 'execution', blockedCalls: execution.report.blockedCalls, toolErrors: execution.report.toolErrors });
          await state.memory?.checkpoint('execution','Ejecutor retornó; llamadas bloqueadas: '+execution.report.blockedCalls+'; errores de herramientas: '+execution.report.toolErrors+'. El trabajo restante requiere inspección.');
          journal?.transition('verifying'); state.lifecycle?.enter('verifying');
          try {
            if (!execution.report.blockedCalls && !execution.report.toolErrors) {
              for (const path of plan.verificationTests ?? []) {
                const test = await runSelectedTest(cwd, path, async (description,spec) => {
                  const answer = await ask(description,spec);
                  if (answer.trim().toLowerCase() === 's' && recovery) assertRecoverySource(cwd, agentDir, recovery);
                  journal?.record({ kind: 'verification-gate', gate: 'test', approved: answer.trim().toLowerCase() === 's' });
                  return answer;
                }, controller.signal);
                tests.push(test);present({kind:'test',value:testSummary(test)});
                observe(observer,{kind:'test-result',status:test.status});
                journal?.record({ kind: 'test', status: test.status, exitCode: test.exitCode, outputTruncated: test.outputTruncated });
                if (test.status !== 'exit-zero') break;
              }
            }
            const after = refreshContext();
            const { verifyTask } = await import('./verification.ts');
            const { createVerifierSession, verifyWithSession } = await import('./verifier-agent.ts');
            verification = await verifyTask({ request: classificationRequest, plan, report: execution.report, before: context, after, tests }, {
              ask, signal: controller.signal, refreshDigest: () => refreshContext().digest,
              onDecision: (gate, approved) => {
                if (approved && recovery) assertRecoverySource(cwd, agentDir, recovery);
                journal?.record({ kind: 'verification-gate', gate, approved });
              },
              complete: async message => {
                const verifierModel = await selectModel(verifierConfig, modelRuntime);
                ports.diagnostic(`Your Gear verifier: ${verifierModel.provider}/${verifierModel.id}\n`);
                return reason(state,'verifier',async()=>verifyWithSession(await createVerifierSession({ cwd, agentDir, modelRuntime, model: verifierModel }),message,controller.signal,state.budget,selectedModelIdentity(verifierModel,verifierConfig.authMode)));
              },
            });
          } catch {
            verification = { status: controller.signal.aborted ? 'cancelled' : 'inconclusive', criteria: [],
              evidence: [], reason: 'No se pudo completar la verificación; los cambios previos pueden permanecer.' };
          }
        }
        if (verification) {
          present({kind:'verification',value:verification});
          observe(observer,{kind:'verification-result',status:verification.status,supported:verification.criteria.filter(c=>c.status==='supported').length,total:plan.acceptanceCriteria.length});
          journal?.record({ kind: 'verification', status: verification.status, supported: verification.criteria.filter(c => c.status === 'supported').length, total: plan.acceptanceCriteria.length });
          await state.memory?.checkpoint('verification','Resultado histórico de revisión: '+verification.status+'; criterios respaldados: '+verification.criteria.filter(c=>c.status==='supported').length+'/'+plan.acceptanceCriteria.length+'. No certifica el estado actual.');
          journal?.finish(verification.status);
        } else {
          journal?.finish(planDecision.status === 'cancelled' ? 'cancelled' : execution.status === 'awaiting-verification' ? 'failed' : execution.status);
        }
        state.status = workflowOutcomeStatus(execution, verification, planDecision.status);
        ports.output(JSON.stringify({ workflowId: journal?.id, assessment, decision, context: contextSummary, plan, planDecision, execution,
          tests: tests.map(({ path, status, exitCode, outputTruncated }) => ({ path, status, exitCode, outputTruncated })), verification }, null, 2) + '\n');
        if (controller.signal.aborted) state.exitCode = 130;
        else if (verification?.status !== 'accepted') state.exitCode = 1;
        return;
      }
      ports.output(JSON.stringify({ assessment, decision, context: contextSummary, plan, planDecision }, null, 2) + '\n');
      if (planDecision.status === 'cancelled') state.exitCode = 1;
      return;
    }
    if (planning && decision.status === 'selected') {
      ports.diagnostic('En este incremento solo se genera un plan para la ruta task. No se ejecutó la solicitud.\n');
    }
    ports.output(JSON.stringify({ assessment, decision }, null, 2) + '\n');
    if (decision.status === 'cancelled') state.exitCode = 1;
    return;
  }
  const { runDirectRequest } = await import('./direct-request.ts');
  if (!directRequest) throw new Error('Falta la solicitud directa.');
  state.lifecycle?.enter('executing');
  const result = await runDirectRequest(directRequest, { cwd, agentDir, modelRuntime, model }, {
    interactive: Boolean(ports.inputTTY && ports.outputTTY), signal: controller.signal, budget:state.budget,selectedModel:selectedModelIdentity(model,config.authMode),observeWorkflow:observer,
    approve: description => approve(description,binary('tool')),
    onCleanupUncertain:()=>{state.journalUncertain=true;state.lifecycle?.markCleanupFailure();},
    output: text => { state.lifecycle?.markResponse(text); ports.output(text); },
    diagnostic: text => { ports.diagnostic(text); },
  });
  state.status = result.status;
  if (result.status !== 'completed') throw result.error;
}


/** One invocation, one state/budget/controller. The host owns the terminal and signal listeners.
 * CLI and TUI use the identical routing, gates, model runtime, journal and cleanup. */
export async function runApplication(args:readonly string[],host:ApplicationPorts,controller=new AbortController()):Promise<ApplicationResult>{
  const managedSecrets=new Set<string>();
  const scrub=(text:string)=>{for(const secret of managedSecrets)text=text.replaceAll(secret,'[REDACTED]');return text;};
  const ports:ApplicationPorts={...host,
    approve:async(description,signal,cancel,spec)=>!!host.inputTTY&&!!host.outputTTY&&!signal.aborted&&await host.approve(description,signal,cancel,spec)&&!signal.aborted,
    ask:async(description,signal,cancel,spec)=>host.inputTTY&&host.diagnosticTTY&&!signal.aborted?await host.ask(description,signal,cancel,spec):'',
    askSetup:async(description,signal,cancel)=>{if(!host.inputTTY||!host.outputTTY||!host.diagnosticTTY||signal.aborted)throw new Error('Setup requiere terminal interactiva.');return host.askSetup(description,signal,cancel);},
    askSecret:host.askSecret?async(description,signal,cancel)=>{if(!host.inputTTY||!host.outputTTY||!host.diagnosticTTY||signal.aborted)throw new Error('Se requiere entrada secreta interactiva.');return host.askSecret!(description,signal,cancel);}:undefined,
    output:text=>{text=scrub(text);host.output(text);observeApplication(host.observe,{kind:'text',channel:'output',text});},
    diagnostic:text=>{text=scrub(text);host.diagnostic(text);observeApplication(host.observe,{kind:'text',channel:'diagnostic',text});},
  };
  const workflowState:CliState={ports,exitCode:0,runtimeEnv:{},managedSecrets};
  let stopDeadline=()=>{};
  let failureReported=false;
  let telemetryFailure:FailureCode|undefined;
  let result:ApplicationResult={exitCode:1,cleanupUncertain:false,cleanupFailed:false};
  try{
    if(controller.signal.aborted)throw new GearFailure('cancelled','La ejecución fue cancelada.');
    if(args[0]!=='telemetry'&&!developerCommand(args)&&!(args.length===1&&['--help','-h','--version'].includes(args[0]))){
      workflowState.runtimeEnv=resolveRuntime(join(homedir(),'.your-gear'),process.env).env;
      const enabled=workflowState.runtimeEnv.YOUR_GEAR_TELEMETRY==='1';
      if(enabled&&workflowState.runtimeEnv.YOUR_GEAR_TELEMETRY_STORAGE==='1'){
        const warn=()=>{try{ports.diagnostic('Your Gear: almacenamiento de telemetría no disponible; continúa sin guardar más eventos.\n');}catch{/* observation only */}};
        try{
          const {createTelemetryStorage,readStorageLimits}=await import('./telemetry/storage.ts');
          workflowState.telemetryStorage=createTelemetryStorage(join(homedir(),'.your-gear'),readStorageLimits(workflowState.runtimeEnv),warn);
        }catch{warn();}
      }
      if(enabled||host.observe)workflowState.telemetry=createTelemetry(invocationKind(args),event=>{
        observeApplication(host.observe,{kind:'observation',event});
        if(enabled){
          workflowState.telemetryStorage?.append(event);
          if(!host.observe)host.diagnostic(TELEMETRY_PREFIX+JSON.stringify(event)+'\n');
        }
      });
    }
  // Preserve standalone informational flags, independent of execution configuration.
  if (args[0]!=='telemetry' && !developerCommand(args) && !(args.length === 1 && ['--help','-h','--version'].includes(args[0]))) {
    const timeout=readDeadlineMs(workflowState.runtimeEnv.YOUR_GEAR_TIMEOUT_MS);
    workflowState.budget=createOperationBudget(controller,readOperationLimits(workflowState.runtimeEnv),text=>{ports.diagnostic(text);},event=>workflowState.telemetry?.operation(event));
    stopDeadline=startDeadline(controller,timeout);
  }
  try { await main(controller,workflowState,args); }
  finally { stopDeadline(); }
  }catch(error){

  const failure=describeFailure(error,controller.signal);
  telemetryFailure=failure.code;
  const cancelled=failure.code==='cancelled'||failure.code==='deadline-exceeded'||failure.code==='attempt-budget-exceeded'||failure.code==='consumption-budget-exceeded'||failure.code==='usage-unavailable';
  if (workflowState.request) workflowState.status = cancelled ? 'cancelled' : 'failed';
  try { workflowState.journal?.finish(cancelled ? 'cancelled' : 'failed'); }
  catch { workflowState.journalUncertain=true; workflowState.lifecycle?.markJournalUncertain(); ports.diagnostic('Your Gear: no se pudo cerrar el registro; revisar estado antes de retomar.\n'); }
  ports.diagnostic(`Your Gear: ${error instanceof Error ? redactError(scrub(error.message)) : 'Error inesperado.'}\n`);
  ports.diagnostic(formatFailure(error,controller.signal));
  failureReported=true;
  workflowState.exitCode = controller.signal.aborted ? failureExitCode(controller.signal) : cancelled ? 130 : 1;

  }finally{

  // A deadline only limits work, not cleanup. Never convert a completed/accepted
  // operation into a failure because of a late interrupt during cleanup.
  const abortedDuringWork=controller.signal.aborted;
  let cleanupUncertain=workflowState.journalUncertain===true;
  let cleanupFailed=false;
  try { await workflowState.memory?.close(); }
  catch { cleanupUncertain=true; cleanupFailed=true; workflowState.lifecycle?.markCleanupFailure(); ports.diagnostic('Your Gear: no se pudo cerrar memoria.\n'); workflowState.exitCode ||= 1; }
  try { workflowState.journal?.close(); }
  catch { cleanupUncertain=true; cleanupFailed=true; workflowState.lifecycle?.markCleanupFailure(true); ports.diagnostic('Your Gear: no se pudo cerrar el archivo de workflow.\n'); workflowState.exitCode ||= 1; }
  if(workflowState.lock){
    if(cleanupUncertain)ports.diagnostic('Your Gear: lock conservado por cleanup incierto; consultá workspace status.\n');
    else try{workflowState.lock.release();}
    catch(error){cleanupFailed=true;workflowState.lifecycle?.markCleanupFailure();ports.diagnostic(formatFailure(error));workflowState.exitCode ||= 1;}
  }
  const status = resolveRequestStatus(workflowState.status, abortedDuringWork);
  if (abortedDuringWork && status !== 'completed' && status !== 'accepted') {
    workflowState.exitCode = failureExitCode(controller.signal);
    if (!failureReported) ports.diagnostic(formatFailure(undefined,controller.signal));
    telemetryFailure??=describeFailure(undefined,controller.signal).code;
  }
  const budgetSummary=workflowState.budget?.summary();
  if (budgetSummary && (budgetSummary.attempts || budgetSummary.maxAttempts !== undefined || budgetSummary.timeoutMs !== undefined || budgetSummary.maxRetries > 0 || budgetSummary.maxReportedTokens !== undefined))
    ports.diagnostic('Your Gear operation budget: '+JSON.stringify(budgetSummary)+'\n');
  if (workflowState.request) {
    ports.diagnostic(formatRequestOutcome(requestOutcome(workflowState.request, status, workflowState.journal?.id),
      workflowState.lifecycle?.summary(status)));
  }
  workflowState.telemetry?.finish({exitCode:Number(workflowState.exitCode??0),requestStatus:workflowState.request?status:undefined,
    failureCode:telemetryFailure,cleanupUncertain,cleanupFailed:cleanupFailed||workflowState.lifecycle?.summary(status).cleanupFailed===true,abortedDuringWork});
  workflowState.telemetryStorage?.close();

    result=Object.freeze({exitCode:workflowState.exitCode,requestStatus:workflowState.request?status:undefined,cleanupUncertain,
      cleanupFailed:cleanupFailed||workflowState.lifecycle?.summary(status).cleanupFailed===true});
  }
  observeApplication(host.observe,{kind:'settled',result});
  return result;
}
