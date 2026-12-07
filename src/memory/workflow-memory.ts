import {binary,type Ask} from '../presentation.ts';
import {measureConnector,observe,type WorkflowObserver} from '../telemetry/workflow-observation.ts';
import { createHash } from 'node:crypto';
import { isAbsolute, relative, sep } from 'node:path';
import { decideTool } from '../policy.ts';
import type { MemoryProvider } from './provider.ts';
import type { MemoryConfig } from './config.ts';
import { closeOnce } from '../connectors/lifecycle.ts';
import { resolveMemoryCapability, type Requirement } from '../connectors/capabilities.ts';
import {readMemoryConfig} from './config.ts';
import { connectYtk } from './ytk.ts';
import { createBrief, checkpointRequest, memoryScope, readCheckpoint, storeCheckpoint, type CheckpointPhase } from './checkpoint.ts';
import { inspectWorkflow, listWorkflows, type WorkflowJournal } from '../workflow-journal.ts';
import { safePreview } from '../verification-evidence.ts';
import type { Plan } from '../plan.ts';

type Options = { cwd:string; agentDir:string; ask:Ask; signal:AbortSignal; warn:(message:string)=>void; connect?:typeof connectYtk;observeWorkflow?:WorkflowObserver };
export type WorkflowMemory = { checkpoint:(phase:CheckpointPhase,observation:string)=>Promise<void>; close:()=>Promise<void> };
const accepted = (s:string)=>s.trim().toLowerCase()==='s';
function check(signal:AbortSignal){if(signal.aborted)throw new Error('La ejecución fue cancelada.');}

async function configFor(options:Options,requirement:Requirement):Promise<MemoryConfig>{
  const {config,resolution}=resolveMemoryCapability(options,requirement);
  if(!config){
    if(resolution.outcome==='degraded')options.warn('Memoria opcional no resuelta ('+resolution.status+').\n');
    throw new Error('Memoria no configurada para este workspace.');
  }
  return config;
}
/** An approval binds the exact user-owned registration, not later edits. */
async function assertApprovedConfig(options:Options,config:MemoryConfig,requirement:Requirement):Promise<void>{
  const current=await configFor(options,requirement);
  check(options.signal);
  if(JSON.stringify(current)!==JSON.stringify(config))throw new Error('La configuración de memoria cambió durante la aprobación.');
}
export async function openWorkflowMemory(options:Options,journal:WorkflowJournal,plan:Plan,files:readonly string[]):Promise<WorkflowMemory|undefined>{
  let provider:MemoryProvider|undefined;
  try{
    check(options.signal);
    const config=await configFor(options,'optional');
    // Keep the database and executable out of the executor's writable scope.
    for(const path of [config.command,config.database]){
      const rel=relative(config.cwd,path);
      if(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep)&&decideTool({cwd:config.cwd,toolName:'read',input:{path}}).type!=='deny')throw new Error('Memoria debe estar fuera del workspace editable.');
    }
    const brief=createBrief(plan,files);
    const answer=await options.ask('Memoria experimental: se guardará localmente este resumen del plan y las rutas seleccionadas, junto con estados y contadores posteriores. No se guardan prompts crudos ni salidas de herramientas. Revisá secretos/datos sensibles. YTK puede migrar la base; no es sandbox.\n'+safePreview({config,brief})+'\n¿Autorizar esta sesión y checkpoints automáticos? [s/N] ',binary('connector'));
    check(options.signal);
    if(!accepted(answer))return undefined;
    await assertApprovedConfig(options,config,'optional');
    provider=await (options.connect??connectYtk)(config,options.signal,true);
    const p=provider;
    await assertApprovedConfig(options,config,'optional');
    const session=await p.start();
    await assertApprovedConfig(options,config,'optional');
    let degraded=false, closing=false;
    const warn=()=>options.warn('Memoria no disponible; se conserva recuperación manual. No se reintenta una escritura incierta.\n');
    const result:WorkflowMemory={
      async checkpoint(phase,observation){
        check(options.signal);
        if(degraded||closing)return;
        try{await assertApprovedConfig(options,config,'optional');await measureConnector('memory','checkpoint',()=>storeCheckpoint(p,session.id,journal,memoryScope(config),phase,brief,observation,()=>{check(options.signal);if(JSON.stringify(readMemoryConfig(options.cwd,options.agentDir))!==JSON.stringify(config))throw Error('Política de memoria modificada.');}),options.signal,options.observeWorkflow);}
        catch{check(options.signal);degraded=true;warn();}
      },
      close: async () => { closing=true; await measureConnector('memory','workflow-close',dispose,options.signal,options.observeWorkflow); },
    };
    const dispose=closeOnce(async () => {
        try{
          if(!degraded&&!options.signal.aborted){await assertApprovedConfig(options,config,'optional');await p.finish(session.id);}
        }catch{observe(options.observeWorkflow,{kind:'connector-phase',connector:'memory',phase:'cleanup-uncertain'});warn();}
        finally{try{await p.close();}catch{observe(options.observeWorkflow,{kind:'connector-phase',connector:'memory',phase:'close-failed'});warn();}}
    });
    return result;
  }catch{
    if(provider)await provider.close().catch(()=>{});
    check(options.signal);
    options.warn('No se pudo iniciar memoria; continúa sin checkpoints.\n');
    return undefined;
  }
}

/** Read only the exact reference, preview historical data, then use the existing recovery gate. */
export async function recoverFromMemory(options:Options,id:string,files:readonly string[]):Promise<{remaining:string;files:string[];parentDigest:string}|undefined>{
  check(options.signal);
  const parent=inspectWorkflow(options.cwd,options.agentDir,id);
  if(parent.complete)throw new Error('El workflow anterior está cerrado; iniciá una tarea nueva.');
  if(parent.requestRoute==='sdd'||parent.events.some(e=>'metadata' in e&&e.metadata.kind==='route'&&e.metadata.decision==='sdd'))throw new Error('La recuperación de SDD requiere revisar el change original; no se convierte a task.');
  const config=await configFor(options,'required');
  const answer=await options.ask('Consultar memoria local para recuperar '+id+' (sin LLM; el binario puede migrar la base).\n'+safePreview(config)+'\n¿Autorizar inicio? [s/N] ',binary('connector'));
  check(options.signal);
  if(!accepted(answer))return undefined;
  await assertApprovedConfig(options,config,'required');
  const provider=await (options.connect??connectYtk)(config,options.signal);
  try{
    await assertApprovedConfig(options,config,'required');
    const checkpoint=await readCheckpoint(provider,parent,memoryScope(config));
    await assertApprovedConfig(options,config,'required');
    check(options.signal);
    const selected=files.length?[...files]:checkpoint.brief.files;
    const remaining=checkpointRequest(checkpoint);
    const review=await options.ask('Contexto histórico recuperado; no acredita qué trabajo terminó. Confirmá el objetivo, el estado actual del repositorio y las rutas que se volverán a leer. No se recuperan comandos de test ni permisos.\n'+safePreview({remaining,files:selected})+'\n¿Usar este contexto para una nueva planificación? [s/N] ',binary('recovery'));
    check(options.signal);
    if(!accepted(review))return undefined;
    await assertApprovedConfig(options,config,'required');
    // Any change to the original journal during the lookup invalidates this selection.
    if(JSON.stringify(inspectWorkflow(options.cwd,options.agentDir,id))!==JSON.stringify(parent))throw new Error('El registro anterior cambió durante la recuperación.');
    return {remaining,files:selected,parentDigest:createHash('sha256').update(JSON.stringify(parent)).digest('hex')};
  }finally{await provider.close();}
}

/** Bounded discovery; names come only from validated exact checkpoints. No LLM. */
export async function listRecoveries(options:Options):Promise<unknown[]>{
  check(options.signal);
  const candidates=listWorkflows(options.cwd,options.agentDir).filter(row=>!row.complete && row.stage!=='unreadable').slice(0,10);
  if(!candidates.some(row=>'hasCheckpoint' in row&&row.hasCheckpoint))return candidates;
  let provider:MemoryProvider|undefined;
  try{
    const config=await configFor(options,'optional');
    const answer=await options.ask('Consultar objetivos de tareas sin cierre desde YTK (sin LLM; el binario puede migrar la base).\n'+safePreview(config)+'\n¿Autorizar inicio? [s/N] ',binary('connector'));
    check(options.signal);
    if(!accepted(answer))return candidates;
    await assertApprovedConfig(options,config,'optional');
    provider=await (options.connect??connectYtk)(config,options.signal);
    const results:unknown[]=[];
    let remaining=5;
    for(const row of candidates){
      check(options.signal);
      if(!('hasCheckpoint' in row)||!row.hasCheckpoint||remaining<=0){results.push(row);continue;}
      remaining--;
      try{
        const parent=inspectWorkflow(options.cwd,options.agentDir,row.id);
        if(parent.complete)continue;
        await assertApprovedConfig(options,config,'optional');
        const cp=await readCheckpoint(provider,parent,memoryScope(config));
        await assertApprovedConfig(options,config,'optional');
        check(options.signal);
        if(JSON.stringify(inspectWorkflow(options.cwd,options.agentDir,row.id))!==JSON.stringify(parent))throw Error('Registro cambió.');
        results.push({...row,objective:cp.brief.objective,checkpointPhase:cp.phase});
      }catch{check(options.signal);results.push({...row,memoryUnavailable:true});}
    }
    await assertApprovedConfig(options,config,'optional');
    return results;
  }catch{
    check(options.signal);
    options.warn('No se pudo consultar memoria; se muestran metadatos locales.\n');
    return candidates;
  }finally{if(provider)await provider.close().catch(()=>{});}
}
