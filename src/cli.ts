#!/usr/bin/env node
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { stdin, stdout, stderr } from 'node:process';
import { createInterface } from 'node:readline/promises';
import { requestApproval } from './approval.ts';
import { readConfiguration, readSettings, USAGE } from './config.ts';
import { analysisPrompt } from './assessment.ts';
import type { AutoHandoff } from './auto-request.ts';
import { approveContext, collectContext, collectContextSelection, parsePlanningArgs } from './context-engine.ts';
import { DEFAULT_CONTEXT_POLICY, parseContextPolicyArgs, recallBudget } from './context-budget.ts';
import { parseTaskArgs, runSelectedTest, type TestEvidence } from './verification-evidence.ts';
import { type VerificationResult } from './verification.ts';
import { createWorkflowJournal, inspectWorkflow, listWorkflows, type WorkflowJournal } from './workflow-journal.ts';
import { prepareRecovery, assertRecoverySource, recoveryRequest } from './workflow-recovery.ts';
import type { WorkflowMemory } from './memory/workflow-memory.ts';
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
import { optInTelemetry,type Telemetry } from './telemetry/events.ts';
import type { FailureCode } from './reliability/failure.ts';

type CliState = { telemetry?:Telemetry; telemetryStorage?:ReturnType<typeof createTelemetryStorage>; lock?: WorkspaceLock; journalUncertain?: boolean; budget?: OperationBudget; journal?: WorkflowJournal; memory?: WorkflowMemory; request?: RequestIdentity; status?: RequestStatus; lifecycle?: RequestLifecycle };

function ensureWorkspace(state:CliState,signal:AbortSignal){
  if(signal.aborted)throw new GearFailure('cancelled','La ejecución fue cancelada.');
  state.lock??=acquireWorkspaceLock(process.cwd(),join(homedir(),'.your-gear'),signal);
}

function beginRequest(state: CliState, request: RequestIdentity, signal:AbortSignal): void {
  if (state.request) throw new Error('La solicitud ya tiene identidad.');
  state.request = { id: request.id, route: request.route };
  stderr.write(`Your Gear request: ${request.id}\n`);
  state.telemetry?.linkRequest(state.request);
  state.lifecycle = createRequestLifecycle(state.request, text => { stderr.write(text); },phase=>state.telemetry?.phase(phase));
  ensureWorkspace(state,signal);
}

function reason<T>(state:CliState,operation:ReasoningOperation,action:()=>Promise<T>):Promise<T>{
  return state.budget ? state.budget.retry(operation,action) : action();
}

async function main(controller: AbortController, state: CliState, args: readonly string[] = process.argv.slice(2), handoff?: AutoHandoff): Promise<void> {
  const observer:WorkflowObserver|undefined=state.telemetry?event=>state.telemetry?.workflow(event):undefined;
  const approve=(description:string)=>measureGate('approval',()=>requestApproval(description,controller.signal,()=>controller.abort()),controller.signal,observer);
  if (Number(process.versions.node.split('.')[0]) < 22 ||
      (Number(process.versions.node.split('.')[0]) === 22 && Number(process.versions.node.split('.')[1]) < 19)) {
    throw new Error('Se requiere Node.js >=22.19.0 (requisito de Pi SDK 1.6.0).');
  }

  if (handoff && (controller.signal.aborted || state.request?.id !== handoff.request.id || state.request?.route !== 'auto' || state.journal)) {
    throw new Error('Transferencia auto inválida o cancelada.');
  }
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) {
    stdout.write(USAGE + '\n');
    return;
  }
  if (args.length === 1 && args[0] === '--version') {
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    stdout.write(manifest.version + '\n');
    return;
  }
  if(developerCommand(args)){
    const result=await runDeveloperCommand(args,{
      cwd:process.cwd(),agentDir:join(homedir(),'.your-gear'),env:process.env,
      signal:controller.signal,interactive:Boolean(stdin.isTTY&&stdout.isTTY&&stderr.isTTY),
      approve:description=>requestApproval(description,controller.signal,()=>controller.abort()),
      ask:async description=>{
        const rl=createInterface({input:stdin,output:stderr});
        const interrupt=()=>{controller.abort();rl.close();};
        rl.on('SIGINT',interrupt);
        let close=()=>{};
        const ended=new Promise<never>((_,reject)=>{close=()=>reject(new Error('Setup interrumpido.'));rl.once('close',close);});
        try{return await Promise.race([rl.question(description,{signal:controller.signal}),ended]);}
        finally{rl.off('SIGINT',interrupt);rl.off('close',close);rl.close();}
      },
      catalog:async()=>{const {ModelRuntime}=await import('@earendil-works/pi-coding-agent');return ModelRuntime.create();},
    });
    stdout.write((result.text?String(result.output):JSON.stringify(result.output,null,2))+'\n');
    process.exitCode=result.exitCode;
    return;
  }
  if(args[0]==='telemetry'){
    const {runTelemetryCommand}=await import('./telemetry/commands.ts');
    const result=await runTelemetryCommand(args.slice(1),{agentDir:join(homedir(),'.your-gear'),signal:controller.signal,
      interactive:Boolean(stdin.isTTY&&stdout.isTTY&&stderr.isTTY),approve:description=>requestApproval(description,controller.signal,()=>controller.abort())});
    stdout.write(JSON.stringify(result.output,null,2)+'\n');
    process.exitCode=result.exitCode;
    return;
  }
  if (args[0] === 'connectors') {
    if (args[1] === 'probe') {
      if(stdin.isTTY && stdout.isTTY && stderr.isTTY)ensureWorkspace(state,controller.signal);
      const { parseCapabilityCheck } = await import('./connectors/capabilities.ts');
      const { probeCapability } = await import('./connectors/probe.ts');
      const { safePreview } = await import('./verification-evidence.ts');
      const selection=parseCapabilityCheck(args.slice(2));
      const result = await measureConnector(selection.kind,'probe',()=>probeCapability({cwd:process.cwd(),agentDir:join(homedir(),'.your-gear')},selection,{
        interactive:Boolean(stdin.isTTY && stdout.isTTY && stderr.isTTY),
        signal:controller.signal, approve,observeWorkflow:observer,
      }),controller.signal,observer,r=>r.status);
      stdout.write(safePreview(result) + '\n');
      if (result.status === 'cancelled') process.exitCode = 130;
      else if (result.outcome === 'blocked') process.exitCode = 1;
      return;
    }
    if (args[1] === 'check') {
      const { parseCapabilityCheck, resolveCapability } = await import('./connectors/capabilities.ts');
      const { safePreview } = await import('./verification-evidence.ts');
      const result = resolveCapability({cwd:process.cwd(),agentDir:join(homedir(),'.your-gear')},parseCapabilityCheck(args.slice(2)));
      stdout.write(safePreview(result) + '\n');
      if (result.outcome === 'blocked') process.exitCode = 1;
      return;
    }
    if (args.length !== 2 || args[1] !== 'list') throw new Error('Uso: your-gear connectors list | connectors check|probe [--optional] memory|rag|mcp NOMBRE|sdd RUTA_JS CHANGE');
    const { listConnectors } = await import('./connectors/registry.ts');
    const { safePreview } = await import('./verification-evidence.ts');
    stdout.write(safePreview(listConnectors(process.cwd(),join(homedir(),'.your-gear'))) + '\n');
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
      const accepted=await approve(description);
      if (accepted) requireConnectorEnabled(join(homedir(),'.your-gear'),'sdd');
      return accepted;
    };
    if (args[1] === 'run') {
      if (!stdin.isTTY || !stdout.isTTY || !stderr.isTTY) throw new Error('La ejecución SDD requiere terminal interactiva.');
      const { parseOpenSpecRunArgs, executeApprovedOpenSpec, refreshSddContext } = await import('./openspec-executor.ts');
      const { planOpenSpec, SDD_PLANNER_SYSTEM_PROMPT } = await import('./openspec-plan.ts');
      const { snapshotOpenSpec } = await import('./openspec-inspect.ts');
      const { safePreview, runSelectedTest } = await import('./verification-evidence.ts');
      const { verifyTask } = await import('./verification.ts');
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
      stderr.write('Your Gear workflow: ' + state.journal.id + '\n');
      const journal=state.journal;
      journal.transition('classifying'); journal.transition('route-review');
      journal.record({kind:'route',recommended:handoff?.assessment.recommendedRoute ?? 'sdd',decision:'sdd'});
      journal.transition('context-review');
      const approval=approve;
      const ask=async(description:string)=>{
        const answer=(await approval(description))?'s':'n';
        if(description.startsWith('Revisar código y pruebas seleccionados') && answer==='s') {
          const {collectContext}=await import('./context-engine.ts');
          const reviewed=collectContext(cwd,[...files,...run.contextFiles,...run.verificationTests],controller.signal);
          journal.record({kind:'context',digest:reviewed.digest,files:reviewed.entries.length,approved:true});
        }
        return answer;
      };
      const settings=readSettings(cwd,agentDir);
      const plannerConfig=readConfiguration(['SDD plan'],process.env,settings,'planner');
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
        approve:approveSddProcess,observeWorkflow:observer,ask,complete:async message=>{
          const {createToolFreeSession,runToolFreeSession}=await import('./tool-free-agent.ts');
          journal.transition('planning'); state.lifecycle?.enter('planning');
          const runtime=await getRuntime(), model=await selectModel(plannerConfig,runtime);
          stderr.write(`Your Gear SDD planner: ${model.provider}/${model.id} (${plannerConfig.authMode})\n`);
          return reason(state,'planner',async()=>{
            const session=await createToolFreeSession({cwd,agentDir,modelRuntime:runtime,model},SDD_PLANNER_SYSTEM_PROMPT);
            return runToolFreeSession(session,complete=>complete(message),controller.signal,state.budget,'planner',selectedModelIdentity(model,plannerConfig.authMode));
          });
        }});
      if(result.status!=='planned'){
        journal.finish(result.status==='cancelled'?'cancelled':'blocked');
        state.status = result.status;
        stdout.write(safePreview(result)+'\n'); process.exitCode=1; return;
      }
      const context=refreshSddContext(cwd,result.source,controller.signal);
      journal.transition('plan-review'); state.lifecycle?.enter('plan-review');
      journal.record({kind:'plan',digest:result.plan.digest,version:result.plan.version,criteria:result.plan.acceptanceCriteria.length,decision:'approved'});
      const executorConfig=readConfiguration(['SDD execution'],process.env,settings,'executor');
      state.lifecycle?.enter('execution-review');
      const execution=await executeApprovedOpenSpec({cwd,request:run.request,source:result.source,context,plan:result.plan,
        planDecision:result.planDecision,verificationTests:run.verificationTests},{ask,signal:controller.signal,
        refreshContext:()=>refreshSddContext(cwd,result.source,controller.signal),execute:async(message,writeScope)=>{
          journal.transition('execution-review');
          journal.record({kind:'effect-baseline',files:effectBaseline(context)});
          const runtime=await getRuntime(),model=await selectModel(executorConfig,runtime);
          stderr.write(`Your Gear SDD executor: ${model.provider}/${model.id}\n`);
          journal.transition('executing'); state.lifecycle?.enter('executing');
          const {createExecutorSession,executeWithSession,SDD_EXECUTOR_SYSTEM_PROMPT}=await import('./executor-agent.ts');
          const session=await createExecutorSession({cwd,agentDir,modelRuntime:runtime,model},async description=>{
            const accepted=(await ask('¿Autorizar '+description+'? [s/N] ')).trim().toLowerCase()==='s';
            journal.record({kind:'tool-approval',approved:accepted}); return accepted;
          },controller.signal,writeScope,SDD_EXECUTOR_SYSTEM_PROMPT,observer);
          try {
            if(refreshSddContext(cwd,result.source,controller.signal).digest!==context.digest)
              throw new Error('El contexto cambió antes de iniciar el ejecutor SDD.');
          } catch(error) { session.session.dispose(); throw error; }
          return executeWithSession(session,message,controller.signal,state.budget,selectedModelIdentity(model,executorConfig.authMode),observer);
        }});
      if(execution.status!=='awaiting-verification'){
        journal.finish(execution.status); state.status = execution.status; stdout.write(safePreview({workflowId:journal.id,...execution})+'\n'); process.exitCode=1; return;
      }
      journal.record({kind:'execution',blockedCalls:execution.report.blockedCalls,toolErrors:execution.report.toolErrors});
      journal.transition('verifying'); state.lifecycle?.enter('verifying');
      const tests:TestEvidence[]=[];
      if(!execution.report.blockedCalls&&!execution.report.toolErrors) for(const path of run.verificationTests){
        const evidence=await runSelectedTest(cwd,path,async description=>{
          const answer=await ask(description);
          journal.record({kind:'verification-gate',gate:'test',approved:answer.trim().toLowerCase()==='s'});
          return answer;
        },controller.signal); tests.push(evidence);
        observe(observer,{kind:'test-result',status:evidence.status});
        journal.record({kind:'test',status:evidence.status,exitCode:evidence.exitCode,outputTruncated:evidence.outputTruncated});
        if(evidence.status!=='exit-zero')break;
      }
      const after=refreshSddContext(cwd,result.source,controller.signal);
      const verifierConfig=readConfiguration(['SDD verification'],process.env,settings,'verifier');
      const verification=await verifyTask({request:run.request,plan:result.plan,report:execution.report,before:context,after,tests},{ask,
        signal:controller.signal,refreshDigest:()=>refreshSddContext(cwd,result.source,controller.signal).digest,
        onDecision:(gate,approved)=>journal.record({kind:'verification-gate',gate,approved}),complete:async message=>{
          const runtime=await getRuntime(),model=await selectModel(verifierConfig,runtime);
          stderr.write(`Your Gear SDD verifier: ${model.provider}/${model.id}\n`);
          const {createVerifierSession,verifyWithSession}=await import('./verifier-agent.ts');
          return reason(state,'verifier',async()=>verifyWithSession(await createVerifierSession({cwd,agentDir,modelRuntime:runtime,model}),message,controller.signal,state.budget,selectedModelIdentity(model,verifierConfig.authMode)));
        }});
      observe(observer,{kind:'verification-result',status:verification.status,supported:verification.criteria.filter(row=>row.status==='supported').length,total:result.plan.acceptanceCriteria.length});
      journal.record({kind:'verification',status:verification.status,supported:verification.criteria.filter(row=>row.status==='supported').length,total:result.plan.acceptanceCriteria.length});
      journal.finish(verification.status);
      state.status = workflowOutcomeStatus(execution, verification);
      stdout.write(safePreview({workflowId:journal.id,source:result.source,plan:result.plan,planDecision:result.planDecision,execution,tests:tests.map(({path,status,exitCode,outputTruncated})=>({path,status,exitCode,outputTruncated})),verification})+'\n');
      if(verification.status!=='accepted')process.exitCode=1;
      return;
    }
    if (args[1] === 'plan' && args.length >= 8) {
      if (!stdin.isTTY || !stdout.isTTY) throw new Error('La planificación SDD requiere terminal interactiva.');
      await preflightSdd();
      const { planOpenSpec, SDD_PLANNER_SYSTEM_PROMPT } = await import('./openspec-plan.ts');
      const { safePreview } = await import('./verification-evidence.ts');
      const cwd = resolve(process.cwd()), agentDir = join(homedir(), '.your-gear');
      ensureWorkspace(state,controller.signal);
      const result = await planOpenSpec({cwd, script:args[2], change:args[3], files:args.slice(4), interactive:true,
        signal:controller.signal, approve:approveSddProcess,observeWorkflow:observer,
        ask:async description => (await approve(description)) ? 's' : 'n',
        complete:async message => {
          const config = readConfiguration(['plan'], process.env, readSettings(cwd,agentDir), 'planner');
          const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
          const { createToolFreeSession, runToolFreeSession } = await import('./tool-free-agent.ts');
          if (controller.signal.aborted) throw new Error('La ejecución fue cancelada.');
          const modelRuntime = config.authMode === 'pi-subscription' ? await ModelRuntime.create() : await (async () => {
            mkdirSync(agentDir, {recursive:true,mode:0o700});
            return ModelRuntime.create({authPath:join(agentDir,'auth.json'),modelsPath:join(agentDir,'models.json')});
          })();
          const model = await selectModel(config, modelRuntime);
          if (controller.signal.aborted) throw new Error('La ejecución fue cancelada.');
          stderr.write(`Your Gear SDD planner: ${model.provider}/${model.id} (${config.authMode})\n`);
          return reason(state,'planner',async()=>{
            const session = await createToolFreeSession({cwd,agentDir,modelRuntime,model},SDD_PLANNER_SYSTEM_PROMPT);
            return runToolFreeSession(session, complete=>complete(message), controller.signal,state.budget,'planner',selectedModelIdentity(model,config.authMode));
          });
        }});
      stdout.write(safePreview(result) + '\n');
      if (result.status !== 'planned') process.exitCode = 1;
      return;
    }
    if (args[1] === 'review' && args.length >= 8) {
      if (!stdin.isTTY || !stdout.isTTY) throw new Error('La revisión requiere terminal interactiva.');
      await preflightSdd();
      const { reviewOpenSpec } = await import('./openspec-review.ts');
      const { safePreview } = await import('./verification-evidence.ts');
      ensureWorkspace(state,controller.signal);
      const result = await reviewOpenSpec({cwd:process.cwd(), script:args[2], change:args[3], files:args.slice(4), interactive:true,
        signal:controller.signal, approve:approveSddProcess,observeWorkflow:observer,
        ask:async description => (await approve(description)) ? 's' : 'n'});
      stdout.write(safePreview({status:result.status, ...(result.context ? {paths:result.context.entries.map(e=>e.path), digest:result.context.digest} : {})}) + '\n');
      if (result.status !== 'reviewed') process.exitCode = 1;
      return;
    }
    if (args.length !== 4 || args[1] !== 'inspect') throw new Error('Uso: your-gear openspec inspect RUTA_ABSOLUTA_JS CHANGE | openspec review RUTA_ABSOLUTA_JS CHANGE ARCHIVOS... | openspec plan RUTA_ABSOLUTA_JS CHANGE ARCHIVOS...');
    if (!stdin.isTTY || !stdout.isTTY) throw new Error('La inspección requiere terminal interactiva.');
    await preflightSdd();
    const { inspectOpenSpec } = await import('./openspec-inspect.ts');
    const { safePreview } = await import('./verification-evidence.ts');
    ensureWorkspace(state,controller.signal);
    const result = await inspectOpenSpec({cwd:process.cwd(), script:args[2], change:args[3], interactive:Boolean(stdin.isTTY && stdout.isTTY), signal:controller.signal, approve:approveSddProcess,observeWorkflow:observer});
    stdout.write(safePreview(result) + '\n');
    return;
  }
  if(args[0]==='memory'&&args[1]==='capture'){
    const {parseCapture,captureMemory}=await import('./memory/capture.ts');
    const input=parseCapture(args.slice(2));
    if(!stdin.isTTY||!stdout.isTTY||!stderr.isTTY)throw new Error('La captura requiere terminal interactiva.');
    ensureWorkspace(state,controller.signal);
    const result=await measureConnector('memory','capture',()=>captureMemory(input,{cwd:process.cwd(),agentDir:join(homedir(),'.your-gear'),signal:controller.signal,interactive:true,
      approve,
      onUncertain:()=>{state.journalUncertain=true;observe(observer,{kind:'connector-phase',connector:'memory',phase:'cleanup-uncertain'});},
    }),controller.signal,observer,r=>r.status);
    stdout.write(JSON.stringify(result)+'\n');
    if(result.status!=='stored')process.exitCode=1;
    return;
  }
  if (args[0] === 'memory') {
    const { parseMemoryCommand, runMemoryCommand } = await import('./memory/commands.ts');
    const { connectYtk } = await import('./memory/ytk.ts');
    const { safePreview } = await import('./verification-evidence.ts');
    const command=parseMemoryCommand(args.slice(1));
    if(args[1]!=='status' && stdin.isTTY && stdout.isTTY)ensureWorkspace(state,controller.signal);
    const result = await measureConnector('memory','command',()=>runMemoryCommand(command, {
      cwd: process.cwd(), agentDir: join(homedir(), '.your-gear'),
      interactive: Boolean(stdin.isTTY && stdout.isTTY), signal: controller.signal,
      approve,
      connect: config => connectYtk(config, controller.signal),
      observe: phase => { observe(observer,{kind:'connector-phase',connector:'memory',phase});stderr.write('Your Gear connector: memory ' + phase + '\n'); },
    }),controller.signal,observer);
    stdout.write(safePreview(result) + '\n');
    return;
  }
  if (args[0]==='workspace') {
    if(args.length!==2||args[1]!=='status')throw new Error('Uso: your-gear workspace status');
    stdout.write(JSON.stringify(workspaceLockStatus(process.cwd(),join(homedir(),'.your-gear')),null,2)+'\n');
    return;
  }
  if(args[0]==='workflow'&&args[1]==='reconcile'){
    if(!args[2])throw new Error('Uso: your-gear workflow reconcile ID [--context archivo]');
    const selection=parsePlanningArgs(args.slice(3));
    if(selection.promptArgs.length)throw new Error('Uso: your-gear workflow reconcile ID [--context archivo]');
    const {safePreview}=await import('./verification-evidence.ts');
    stdout.write(safePreview(inspectReconciliation(process.cwd(),join(homedir(),'.your-gear'),args[2],selection.files,controller.signal))+'\n');
    return;
  }
  if (args[0] === 'workflows' && args.length === 1) {
    stdout.write(JSON.stringify(listWorkflows(process.cwd(), join(homedir(), '.your-gear')), null, 2) + '\n');
    return;
  }
  if (args[0] === 'workflow' && args.length === 2) {
    stdout.write(JSON.stringify(inspectWorkflow(process.cwd(), join(homedir(), '.your-gear'), args[1]), null, 2) + '\n');
    return;
  }
  if (args[0] === 'workflows' || args[0] === 'workflow') throw new Error('Uso: your-gear workflows | your-gear workflow ID');
  const auto = args[0] === '--auto';
  if (handoff && (args[0] !== '--run-task' || handoff.decision.route !== 'task' || handoff.assessment.recommendedRoute !== 'task')) throw new Error('Transferencia task inválida.');
  if (auto && (!stdin.isTTY || !stdout.isTTY || !stderr.isTTY)) {
    throw new Error('La entrada automática requiere terminal interactiva.');
  }
  const recovering = args[0] === '--recover';
  const executing = args[0] === '--run-task' || recovering;
  let taskStart = recovering ? 2 : 1;
  const explicitRecord = !recovering && executing && args[taskStart] === '--record';
  if (explicitRecord) taskStart++;
  const useMemory = executing && args[taskStart] === '--memory';
  if (useMemory) taskStart++;
  const recording = recovering || explicitRecord || useMemory;
  const planning = args[0] === '--plan' || executing;
  const review = auto || args[0] === '--review-route' || planning;
  const classify = args[0] === '--analyze-only' || review;
  if (review && (!stdin.isTTY || !stderr.isTTY)) {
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
  const ask = (description: string): Promise<string> => measureGate('review',async()=>{
    const rl = createInterface({ input: stdin, output: stderr });
    const onInterrupt = () => { controller.abort(); rl.close(); };
    rl.on('SIGINT', onInterrupt);
    let onClose: () => void = () => {};
    const closed = new Promise<string>(resolve => { onClose = () => resolve(''); rl.once('close', onClose); });
    try { return await Promise.race([rl.question(description, { signal: controller.signal }), closed]); }
    catch { return ''; }
    finally { rl.off('SIGINT', onInterrupt); rl.off('close', onClose); rl.close(); }
  },controller.signal,observer);

  let assistedDigest: string | undefined;
  const memoryOptions = { observeWorkflow:observer,cwd: process.cwd(), agentDir: join(homedir(), '.your-gear'), ask, signal: controller.signal, warn: (message:string) => stderr.write(message) };
  if(recovering)ensureWorkspace(state,controller.signal);
  if (recovering && args.length === 1) {
    const { listRecoveries } = await import('./memory/workflow-memory.ts');
    const { safePreview } = await import('./verification-evidence.ts');
    stdout.write(safePreview(await measureConnector('memory','list-recoveries',()=>listRecoveries(memoryOptions),controller.signal,observer)) + '\n');
    stderr.write('Seleccioná un UUID y ejecutá --recover ID --verify-test archivo. Los registros sin cierre podrían seguir activos.\n');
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
    if (!restored) { stdout.write(JSON.stringify({status:'cancelled'}) + '\n'); process.exitCode=1; return; }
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
    stdout.write(JSON.stringify({ status: 'cancelled' }, null, 2) + '\n');
    process.exitCode = 1;
    return;
  }
  if (assistedDigest && recovery?.parentDigest !== assistedDigest) throw new Error('El registro anterior cambió; revisá la recuperación.');
  if (recording) {
    if (!taskRequest) throw new Error('Falta la identidad de solicitud task.');
    state.journal = createWorkflowJournal(process.cwd(), join(homedir(), '.your-gear'), taskRequest);
    state.telemetry?.linkWorkflow(state.journal.id,recovery?.parentId);
    stderr.write('Your Gear workflow: ' + state.journal.id + '\n');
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
  if (sessionArgs.mcpName && (!stdin.isTTY || !stdout.isTTY)) {
    throw new Error('MCP requiere una terminal interactiva para autorizar el inicio.');
  }
  const agentDir = join(homedir(), '.your-gear');
  if (sessionArgs.mcpName) {
    const { requireCapability } = await import('./connectors/capabilities.ts');
    requireCapability({cwd:process.cwd(),agentDir}, {kind:'mcp',requirement:'required',name:sessionArgs.mcpName});
  }
  const settings = showStatus || listModels ? undefined : readSettings(process.cwd(), agentDir);
  const config = showStatus || listModels ? undefined : readConfiguration(sessionArgs.promptArgs, process.env, settings, classify ? 'classifier' : 'default');
  const plannerConfig = planning ? readConfiguration(['plan'], process.env, settings, 'planner') : undefined;
  const executorConfig = executing ? readConfiguration(['execute'], process.env, settings, 'executor') : undefined;
  const verifierConfig = executing ? readConfiguration(['verify'], process.env, settings, 'verifier') : undefined;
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
    stdout.write(modelRuntime.isUsingSubscription('openai')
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
    stdout.write(models.map(({ id }) => id).join('\n') + '\n');
    return;
  }

  if (!config) throw new Error('Configuración no encontrada.');
  const model = await selectModel(config, modelRuntime);
  stderr.write(`Your Gear: ${model.provider}/${model.id} (${config.authMode})\n`);

  const cwd = resolve(process.cwd());
  if (autoRequest && autoInput) {
    const { runAutoRequest } = await import('./auto-request.ts');
    const { createClassifierSession, classifyWithSession } = await import('./assessment-agent.ts');
    const result = await runAutoRequest(autoRequest, autoInput, {
      signal: controller.signal, ask: description => {
        state.lifecycle?.enter('route-review');
        return ask(description);
      },
      classify: async prompt => {
        state.lifecycle?.enter('classifying');
        return reason(state,'classifier',async()=>classifyWithSession(await createClassifierSession({ cwd, agentDir, modelRuntime, model }),prompt,controller.signal,state.budget,selectedModelIdentity(model,config.authMode)));
      },
      executeDirect: async directRequest => {
        const { runDirectRequest } = await import('./direct-request.ts');
        const directConfig = readConfiguration([directRequest.prompt], process.env, settings, 'default');
        const directModel = await selectModel(directConfig, modelRuntime);
        stderr.write(`Your Gear auto: simple -> direct (${directModel.provider}/${directModel.id})\n`);
        state.lifecycle?.enter('executing');
        const directResult = await runDirectRequest(directRequest, { cwd, agentDir, modelRuntime, model: directModel }, {
          interactive: Boolean(stdin.isTTY && stdout.isTTY && stderr.isTTY), signal: controller.signal, budget:state.budget,selectedModel:selectedModelIdentity(directModel,directConfig.authMode),observeWorkflow:observer,
          approve: description => approve(description),
          output: text => { state.lifecycle?.markResponse(text); stdout.write(text); },
          diagnostic: text => { stderr.write(text); },
        });
        if (directResult.status !== 'completed') throw directResult.error;
      },
      executeWorkflow: next => main(controller, state, next.args, next),
    });
    if (result.status === 'dispatched') return;
    state.status = result.status;
    if (result.status !== 'completed') {
      const { safePreview } = await import('./verification-evidence.ts');
      stdout.write(safePreview(result) + '\n');
      process.exitCode = 1;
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
    if (!review) {
      stdout.write(JSON.stringify(assessment, null, 2) + '\n');
      return;
    }
    const { reviewRoute } = await import('./route-review.ts');
    journal?.transition('route-review'); state.lifecycle?.enter('route-review');
    const decision = handoff?.decision ?? await reviewRoute(assessment, ask, controller.signal);
    journal?.record({ kind: 'route', recommended: assessment.recommendedRoute, decision: decision.status === 'selected' ? decision.route : decision.status });
    if (executing && (decision.status !== 'selected' || decision.route !== 'task')) {
      stdout.write(JSON.stringify({ workflowId: journal?.id, assessment, decision, execution: { status: 'blocked', reason: 'La ejecución experimental requiere selección explícita de task.' } }, null, 2) + '\n');
      journal?.finish(decision.status === 'cancelled' ? 'cancelled' : 'blocked');
      state.status = taskRouteStatus(decision) ?? 'blocked';
      process.exitCode = 1;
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
      stderr.write('Your Gear context selection: '+JSON.stringify({files:context.entries.length,explicit:selection.sources.filter(s=>s.source==='explicit').length,omittedDefaults:selection.omittedDefaults,localBytes:context.bytes,totalBytes:contextPolicy.totalBytes,remainingRecallBytes})+'\n');
      const contextApproved = await approveContext(context, ask, controller.signal);
      journal?.record({ kind: 'context', digest: context.digest, files: context.entries.length, approved: contextApproved });
      if (!contextApproved) {
        journal?.finish('cancelled');
        if (executing) state.status = 'cancelled';
        stdout.write(JSON.stringify({ workflowId: journal?.id, assessment, decision, context: contextSummary, planDecision: { status: 'cancelled' } }, null, 2) + '\n');
        process.exitCode = 1;
        return;
      }
      let recall:RecallSnapshot|undefined;
      let documents:DocumentSnapshot|undefined;
      let recallStatus:import('./context-evaluation.ts').PlanningEvaluation['recallStatus']='baseline';
      const usesRecall=!!(recallOptions.query||recallOptions.bootstrap);
      if(usesRecall){
        const recalled=await measureConnector('memory',recallOptions.bootstrap?'bootstrap':'recall',()=>recallForPlanning(recallOptions.query??classificationRequest,{
          bootstrap:recallOptions.bootstrap,maxBytes:remainingRecallBytes,
          ...memoryOptions,
          onQuality:quality=>{stderr.write('Your Gear memory quality: '+JSON.stringify(quality)+'\n');},
          onCleanupUncertain:()=>{state.journalUncertain=true;state.lifecycle?.markCleanupFailure();observe(observer,{kind:'connector-phase',connector:'memory',phase:'cleanup-uncertain'});},
        }),controller.signal,observer,r=>r.status);
        recallStatus=recalled.status;
        if(recalled.status==='approved'){
          recall=recalled.snapshot;
          const metadata={kind:'memory-recall' as const,status:'approved' as const,count:recall.entries.length,bytes:recall.bytes,digest:recall.digest,scopeDigest:recall.scopeDigest};
          journal?.record(metadata);
          stderr.write('Your Gear memory recall: '+JSON.stringify(metadata)+'\n');
        }else{
          journal?.record({kind:'memory-recall',status:recalled.status});
          stderr.write('Your Gear memory recall: '+JSON.stringify({status:recalled.status})+'; continúa sin memoria histórica.\n');
        }
        if(collectContext(cwd,contextFiles,controller.signal,contextPolicy).digest!==context.digest)throw new Error('El contexto local cambió durante recall; repetí la revisión.');
      }
      if(ragOptions.query){
        const result=await measureConnector('rag','document-recall',()=>documentsForPlanning(ragOptions.query!,{
          ...memoryOptions,maxBytes:remainingRecallBytes,
          onSelection:counts=>stderr.write('Your Gear document selection: '+JSON.stringify(counts)+'\n'),
        }),controller.signal,observer,r=>r.status);
        if(result.status==='approved'){
          documents=result.snapshot;
          const metadata={kind:'document-recall' as const,status:'approved' as const,count:documents.entries.length,bytes:documents.bytes,digest:documents.digest,registrationDigest:documents.registrationDigest};
          journal?.record(metadata);
          stderr.write('Your Gear document recall: '+JSON.stringify(metadata)+'\n');
        }else{
          journal?.record({kind:'document-recall',status:result.status});
          stderr.write('Your Gear document recall: '+JSON.stringify({status:result.status})+'; continúa sin documentos.\n');
        }
        if(collectContext(cwd,contextFiles,controller.signal,contextPolicy).digest!==context.digest)throw new Error('El contexto local cambió durante la consulta documental.');
      }
      journal?.transition('planning'); state.lifecycle?.enter('planning');
      const plannerModel = await selectModel(plannerConfig, modelRuntime);
      stderr.write(`Your Gear planner: ${plannerModel.provider}/${plannerModel.id}\n`);
      const { createPlannerSession, planWithSession } = await import('./planner-agent.ts');
      const { reviewPlan, PLANNER_SYSTEM_PROMPT } = await import('./plan.ts');
      const beforePlanning=state.budget?.summary(),planningStarted=performance.now();
      const plan = await reason(state,'planner',async()=>{
        if(recall)assertRecallScope({cwd,agentDir},recall);
        if(documents)assertDocumentScope({cwd,agentDir},documents);
        const session=await createPlannerSession({ cwd, agentDir, modelRuntime, model: plannerModel });
        try{
          if(recall)assertRecallScope({cwd,agentDir},recall);
          if(documents)assertDocumentScope({cwd,agentDir},documents);
          if((usesRecall||ragOptions.query||policyOptions.explicit)&&collectContext(cwd,contextFiles,controller.signal,contextPolicy).digest!==context.digest)throw new Error('El contexto local cambió antes del planner; repetí la revisión.');
        }catch(error){session.dispose();throw error;}
        return planWithSession(session,classificationRequest,assessment,controller.signal,context,verificationTests,state.budget,recall,documents,selectedModelIdentity(plannerModel,plannerConfig.authMode));
      });
      if(args[0]==='--plan'&&!ragOptions.query&&beforePlanning&&state.budget&&plan.inputDigest){
        try{
        const {planningEvaluation,PLANNING_EVAL_PREFIX}=await import('./context-evaluation.ts');
        const afterPlanning=state.budget.summary();
        const evaluation=planningEvaluation({
          request:classificationRequest,contextDigest:context.digest,assessment,
          environment:{classifier:[model.provider,model.id,config.authMode],planner:[plannerModel.provider,plannerModel.id,plannerConfig.authMode],system:PLANNER_SYSTEM_PROMPT,contextPolicy,
            limits:[process.env.YOUR_GEAR_TIMEOUT_MS??null,afterPlanning.timeoutMs,afterPlanning.maxAttempts,afterPlanning.maxRetries,afterPlanning.retryBaseMs,afterPlanning.retryCapMs,afterPlanning.maxReportedTokens]},
          verificationTests,inputDigest:plan.inputDigest,planDigest:plan.digest,recallStatus,localBytes:context.bytes,
          recallBytes:recall?.bytes??0,criteria:plan.acceptanceCriteria.length,unknowns:plan.unknowns.length,
          before:beforePlanning,after:afterPlanning,elapsedMs:performance.now()-planningStarted,
        });
        stderr.write('\n'+PLANNING_EVAL_PREFIX+JSON.stringify(evaluation)+'\n');
        }catch{stderr.write('Your Gear: no se pudo generar el diagnóstico de evaluación del planner.\n');}
      }
      journal?.transition('plan-review'); state.lifecycle?.enter('plan-review');
      const planDecision = await reviewPlan(plan, ask, controller.signal);
      journal?.record({ kind: 'plan', digest: plan.digest, version: plan.version, criteria: plan.acceptanceCriteria.length, decision: planDecision.status });
      if (useMemory && journal && planDecision.status === 'approved') {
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
            stderr.write(`Your Gear executor: ${executorModel.provider}/${executorModel.id}\n`);
            const executor = await createExecutorSession({ cwd, agentDir, modelRuntime, model: executorModel },
              async description => {
                const approved = (await ask('¿Autorizar ' + description + '? [s/N] ')).trim().toLowerCase() === 's';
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
            return executeWithSession(executor, message, controller.signal,state.budget,selectedModelIdentity(executorModel,executorConfig.authMode),observer);
          },
        });
        const tests: TestEvidence[] = [];
        let verification: VerificationResult | undefined;
        if (execution.status === 'awaiting-verification' && verifierConfig) {
          journal?.record({ kind: 'execution', blockedCalls: execution.report.blockedCalls, toolErrors: execution.report.toolErrors });
          await state.memory?.checkpoint('execution','Ejecutor retornó; llamadas bloqueadas: '+execution.report.blockedCalls+'; errores de herramientas: '+execution.report.toolErrors+'. El trabajo restante requiere inspección.');
          journal?.transition('verifying'); state.lifecycle?.enter('verifying');
          try {
            if (!execution.report.blockedCalls && !execution.report.toolErrors) {
              for (const path of plan.verificationTests ?? []) {
                const test = await runSelectedTest(cwd, path, async description => {
                  const answer = await ask(description);
                  if (answer.trim().toLowerCase() === 's' && recovery) assertRecoverySource(cwd, agentDir, recovery);
                  journal?.record({ kind: 'verification-gate', gate: 'test', approved: answer.trim().toLowerCase() === 's' });
                  return answer;
                }, controller.signal);
                tests.push(test);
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
                stderr.write(`Your Gear verifier: ${verifierModel.provider}/${verifierModel.id}\n`);
                return reason(state,'verifier',async()=>verifyWithSession(await createVerifierSession({ cwd, agentDir, modelRuntime, model: verifierModel }),message,controller.signal,state.budget,selectedModelIdentity(verifierModel,verifierConfig.authMode)));
              },
            });
          } catch {
            verification = { status: controller.signal.aborted ? 'cancelled' : 'inconclusive', criteria: [],
              evidence: [], reason: 'No se pudo completar la verificación; los cambios previos pueden permanecer.' };
          }
        }
        if (verification) {
          observe(observer,{kind:'verification-result',status:verification.status,supported:verification.criteria.filter(c=>c.status==='supported').length,total:plan.acceptanceCriteria.length});
          journal?.record({ kind: 'verification', status: verification.status, supported: verification.criteria.filter(c => c.status === 'supported').length, total: plan.acceptanceCriteria.length });
          await state.memory?.checkpoint('verification','Resultado histórico de revisión: '+verification.status+'; criterios respaldados: '+verification.criteria.filter(c=>c.status==='supported').length+'/'+plan.acceptanceCriteria.length+'. No certifica el estado actual.');
          journal?.finish(verification.status);
        } else {
          journal?.finish(planDecision.status === 'cancelled' ? 'cancelled' : execution.status === 'awaiting-verification' ? 'failed' : execution.status);
        }
        state.status = workflowOutcomeStatus(execution, verification, planDecision.status);
        stdout.write(JSON.stringify({ workflowId: journal?.id, assessment, decision, context: contextSummary, plan, planDecision, execution,
          tests: tests.map(({ path, status, exitCode, outputTruncated }) => ({ path, status, exitCode, outputTruncated })), verification }, null, 2) + '\n');
        if (controller.signal.aborted) process.exitCode = 130;
        else if (verification?.status !== 'accepted') process.exitCode = 1;
        return;
      }
      stdout.write(JSON.stringify({ assessment, decision, context: contextSummary, plan, planDecision }, null, 2) + '\n');
      if (planDecision.status === 'cancelled') process.exitCode = 1;
      return;
    }
    if (planning && decision.status === 'selected') {
      stderr.write('En este incremento solo se genera un plan para la ruta task. No se ejecutó la solicitud.\n');
    }
    stdout.write(JSON.stringify({ assessment, decision }, null, 2) + '\n');
    if (decision.status === 'cancelled') process.exitCode = 1;
    return;
  }
  const { runDirectRequest } = await import('./direct-request.ts');
  if (!directRequest) throw new Error('Falta la solicitud directa.');
  state.lifecycle?.enter('executing');
  const result = await runDirectRequest(directRequest, { cwd, agentDir, modelRuntime, model }, {
    interactive: Boolean(stdin.isTTY && stdout.isTTY), signal: controller.signal, budget:state.budget,selectedModel:selectedModelIdentity(model,config.authMode),observeWorkflow:observer,
    approve: description => approve(description),
    output: text => { state.lifecycle?.markResponse(text); stdout.write(text); },
    diagnostic: text => { stderr.write(text); },
  });
  state.status = result.status;
  if (result.status !== 'completed') throw result.error;
}

const controller = new AbortController();
const onSigint = () => controller.abort(new GearFailure('cancelled','La ejecución fue cancelada.'));
process.on('SIGINT', onSigint);
const workflowState: CliState = {};
let stopDeadline = () => {};
let failureReported = false;
let telemetryFailure:FailureCode|undefined;
async function runCli() {
  const args=process.argv.slice(2);
  if(args[0]!=='telemetry'&&!developerCommand(args)){
    if(process.env.YOUR_GEAR_TELEMETRY==='1'&&process.env.YOUR_GEAR_TELEMETRY_STORAGE==='1'&&!(args.length===1&&['--help','-h','--version'].includes(args[0]))){
      const warn=()=>{try{stderr.write('Your Gear: almacenamiento de telemetría no disponible; continúa sin guardar más eventos.\n');}catch{/* observation only */}};
      try{
        const {createTelemetryStorage,readStorageLimits}=await import('./telemetry/storage.ts');
        workflowState.telemetryStorage=createTelemetryStorage(join(homedir(),'.your-gear'),readStorageLimits(process.env),warn);
      }catch{warn();}
    }
    workflowState.telemetry=optInTelemetry(process.env,args,text=>{stderr.write(text);},event=>workflowState.telemetryStorage?.append(event));
  }
  // Preserve standalone informational flags, independent of execution configuration.
  if (args[0]!=='telemetry' && !developerCommand(args) && !(args.length === 1 && ['--help','-h','--version'].includes(args[0]))) {
    const timeout=readDeadlineMs(process.env.YOUR_GEAR_TIMEOUT_MS);
    workflowState.budget=createOperationBudget(controller,readOperationLimits(process.env),text=>{stderr.write(text);},event=>workflowState.telemetry?.operation(event));
    stopDeadline=startDeadline(controller,timeout);
  }
  try { await main(controller,workflowState,args); }
  finally { stopDeadline(); }
}
runCli().catch((error: unknown) => {
  const failure=describeFailure(error,controller.signal);
  telemetryFailure=failure.code;
  const cancelled=failure.code==='cancelled'||failure.code==='deadline-exceeded'||failure.code==='attempt-budget-exceeded'||failure.code==='consumption-budget-exceeded'||failure.code==='usage-unavailable';
  if (workflowState.request) workflowState.status = cancelled ? 'cancelled' : 'failed';
  try { workflowState.journal?.finish(cancelled ? 'cancelled' : 'failed'); }
  catch { workflowState.journalUncertain=true; workflowState.lifecycle?.markJournalUncertain(); stderr.write('Your Gear: no se pudo cerrar el registro; revisar estado antes de retomar.\n'); }
  stderr.write(`Your Gear: ${error instanceof Error ? redactError(error.message) : 'Error inesperado.'}\n`);
  stderr.write(formatFailure(error,controller.signal));
  failureReported=true;
  process.exitCode = controller.signal.aborted ? failureExitCode(controller.signal) : cancelled ? 130 : 1;
}).finally(async () => {
  // A deadline only limits work, not cleanup. Never convert a completed/accepted
  // operation into a failure because of a late interrupt during cleanup.
  const abortedDuringWork=controller.signal.aborted;
  let cleanupUncertain=workflowState.journalUncertain===true;
  let cleanupFailed=false;
  try { await workflowState.memory?.close(); }
  catch { cleanupUncertain=true; cleanupFailed=true; workflowState.lifecycle?.markCleanupFailure(); stderr.write('Your Gear: no se pudo cerrar memoria.\n'); process.exitCode ||= 1; }
  try { workflowState.journal?.close(); }
  catch { cleanupUncertain=true; cleanupFailed=true; workflowState.lifecycle?.markCleanupFailure(true); stderr.write('Your Gear: no se pudo cerrar el archivo de workflow.\n'); process.exitCode ||= 1; }
  if(workflowState.lock){
    if(cleanupUncertain)stderr.write('Your Gear: lock conservado por cleanup incierto; consultá workspace status.\n');
    else try{workflowState.lock.release();}
    catch(error){cleanupFailed=true;workflowState.lifecycle?.markCleanupFailure();stderr.write(formatFailure(error));process.exitCode ||= 1;}
  }
  process.off('SIGINT', onSigint);
  const status = resolveRequestStatus(workflowState.status, abortedDuringWork);
  if (abortedDuringWork && status !== 'completed' && status !== 'accepted') {
    process.exitCode = failureExitCode(controller.signal);
    if (!failureReported) stderr.write(formatFailure(undefined,controller.signal));
    telemetryFailure??=describeFailure(undefined,controller.signal).code;
  }
  const budgetSummary=workflowState.budget?.summary();
  if (budgetSummary && (budgetSummary.attempts || budgetSummary.maxAttempts !== undefined || budgetSummary.timeoutMs !== undefined || budgetSummary.maxRetries > 0 || budgetSummary.maxReportedTokens !== undefined))
    stderr.write('Your Gear operation budget: '+JSON.stringify(budgetSummary)+'\n');
  if (workflowState.request) {
    stderr.write(formatRequestOutcome(requestOutcome(workflowState.request, status, workflowState.journal?.id),
      workflowState.lifecycle?.summary(status)));
  }
  workflowState.telemetry?.finish({exitCode:Number(process.exitCode??0),requestStatus:workflowState.request?status:undefined,
    failureCode:telemetryFailure,cleanupUncertain,cleanupFailed:cleanupFailed||workflowState.lifecycle?.summary(status).cleanupFailed===true,abortedDuringWork});
  workflowState.telemetryStorage?.close();
});
