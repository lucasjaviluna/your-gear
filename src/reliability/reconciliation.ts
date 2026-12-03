import { createHash } from 'node:crypto';
import { collectContext, type ContextSnapshot } from '../context-engine.ts';
import { inspectWorkflow, type WorkflowRecord } from '../workflow-journal.ts';

export type FileFingerprint={pathDigest:string;contentDigest:string};
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
function pathDigest(path:string){return hash(process.platform==='win32'?path.toLowerCase():path);}
export function effectBaseline(context:ContextSnapshot):FileFingerprint[]{
  return context.entries.map(entry=>({pathDigest:pathDigest(entry.path),contentDigest:hash(entry.content)}));
}

/** Local evidence only; compares selected textual snapshots, not complete repo state.
 * Unreadable/missing paths are deliberately indistinguishable. No file content is emitted.
 */
export function reconcileWorkflow(record:WorkflowRecord,cwd:string,files:readonly string[],signal?:AbortSignal){
  if(files.length>8)throw new Error('Se admiten hasta 8 archivos de reconciliación.');
  const baseline=record.events.flatMap(e=>'metadata' in e&&e.metadata.kind==='effect-baseline'?[e.metadata.files]:[]).at(-1);
  const historical=new Map(baseline?.map(e=>[e.pathDigest,e.contentDigest]));
  const rows=files.map(path=>{
    if(signal?.aborted)throw new Error('La ejecución fue cancelada.');
    try{
      const context=collectContext(cwd,[path],signal);
      const entry=context.entries[0];
      if(!entry)throw new Error('Archivo no disponible.');
      const key=pathDigest(entry.path),previous=historical.get(key);
      return {path:entry.path,status:previous===undefined?'not-recorded' as const:previous===hash(entry.content)?'unchanged' as const:'changed' as const};
    }catch{
      if(signal?.aborted)throw new Error('La ejecución fue cancelada.');
      return {path,status:'unavailable' as const};
    }
  });
  const executionReturned=record.events.some(e=>'metadata' in e&&e.metadata.kind==='execution');
  return {workflowId:record.id,stage:record.stage,complete:record.complete,effectsMayHaveOccurred:record.effectsMayHaveOccurred,
    executionReturned,baselineAvailable:baseline!==undefined,files:rows,
    unreviewedBaselineFiles:Math.max(0,historical.size-new Set(rows.filter(r=>r.status==='changed'||r.status==='unchanged').map(r=>pathDigest(r.path))).size),
    conclusion:'manual-review-required' as const};
}
export function inspectReconciliation(cwd:string,agentDir:string,id:string,files:readonly string[],signal?:AbortSignal){
  return reconcileWorkflow(inspectWorkflow(cwd,agentDir,id),cwd,files,signal);
}
