import {binary,type Ask} from './presentation.ts';
import { collectContext } from './context-engine.ts';
import { reconcileWorkflow } from './reliability/reconciliation.ts';
import { createHash } from 'node:crypto';
import { inspectWorkflow, type WorkflowRecord } from './workflow-journal.ts';

export type RecoveryLink = { parentId: string; parentDigest: string };
function eligible(parent:WorkflowRecord){
  if(parent.requestRoute==='sdd'||parent.events.some(e=>'metadata' in e&&e.metadata.kind==='route'&&e.metadata.decision==='sdd'))
    throw new Error('No se recupera SDD como task: revisá la reconciliación e iniciá un nuevo openspec run con alcance explícito.');
  if(parent.complete&&(parent.stage==='accepted'||!parent.effectsMayHaveOccurred))
    throw new Error('El workflow anterior está cerrado; iniciá una tarea nueva.');
}
function digest(record: WorkflowRecord): string {
  return createHash('sha256').update(JSON.stringify(record)).digest('hex');
}

/** A recovery is a new attempt, never a continuation of a saved authority. */
export async function prepareRecovery(input: {
  cwd: string; agentDir: string; id: string; remaining: string; files: readonly string[];
}, ask: Ask, signal?: AbortSignal): Promise<RecoveryLink | undefined> {
  const check = () => { if (signal?.aborted) throw new Error('La ejecución fue cancelada.'); };
  check();
  if (!input.remaining.trim() || input.remaining.length > 20000) throw new Error('Indicá el trabajo pendiente explícitamente.');
  const parent = inspectWorkflow(input.cwd,input.agentDir,input.id);
  eligible(parent);
  if (parent.effectsMayHaveOccurred && !input.files.length) throw new Error('Seleccioná al menos un archivo actualizado con --context para recuperar una tarea con posibles efectos.');
  const parentDigest = digest(parent);
  const contextDigest=input.files.length?collectContext(input.cwd,input.files,signal).digest:undefined;
  const reconciliation=reconcileWorkflow(parent,input.cwd,input.files,signal);
  if(contextDigest!==undefined&&collectContext(input.cwd,input.files,signal).digest!==contextDigest)throw new Error('El contexto de recuperación cambió antes de la aprobación.');
  const answer = await ask([
    'Recuperación guiada: ' + parent.id,
    'Última fase registrada: ' + parent.stage,
    'Posibles efectos anteriores: ' + (parent.effectsMayHaveOccurred ? 'sí' : 'no registrados'),
    'Evidencia local (no acredita qué trabajo terminó): ' + JSON.stringify(reconciliation).replace(/[\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')),
    'El registro no permite saber si el proceso anterior sigue activo ni todos los archivos que cambió.',
    'Confirmá que la ejecución anterior y sus procesos terminaron, que inspeccionaste el workspace y que la solicitud describe solo el trabajo pendiente.',
    'Se creará un nuevo workflow con nueva clasificación, contexto, plan y todas las aprobaciones. No se reproducen llamadas ni se recuperan permisos.',
    '¿Iniciar una nueva ejecución vinculada? [s/N] ',
  ].join('\n'),binary('recovery'));
  check();
  if (answer.trim().toLowerCase() !== 's') return undefined;
  const link = { parentId: parent.id, parentDigest };
  assertRecoverySource(input.cwd,input.agentDir,link);
  if(contextDigest!==undefined&&collectContext(input.cwd,input.files,signal).digest!==contextDigest)throw new Error('El contexto de recuperación cambió durante la aprobación.');
  return link;
}

export function assertRecoverySource(cwd: string, agentDir: string, link: RecoveryLink): void {
  const current = inspectWorkflow(cwd,agentDir,link.parentId);
  if (digest(current) !== link.parentDigest) throw new Error('El registro anterior cambió; revisá el estado antes de recuperar.');
  eligible(current);
}

/** No original prompt, approval, plan or tool result is imported. */
export function recoveryRequest(remaining: string): string {
  const request = 'Recuperación de una tarea previa: pueden existir cambios parciales. Revisá el contexto actual, no repitas efectos ya realizados y planificá solo el trabajo pendiente indicado. Si falta información, pedí aclaración.\n\nTrabajo pendiente indicado por el usuario:\n' + remaining;
  if (request.length > 20000) throw new Error('La solicitud de recuperación es demasiado larga.');
  return request;
}
