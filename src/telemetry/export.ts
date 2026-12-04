import {request as httpRequest} from 'node:http';
import {request as httpsRequest} from 'node:https';
import type {TelemetryHistory} from './storage.ts';

const MAX_RESPONSE=16*1024;
const MAX_PAYLOAD=64*1024;
const generic=()=>new Error('Exportación OTLP no confirmada; no se reintenta automáticamente.');
/** Aggregate-only projection. No run/workflow/request IDs, model labels, paths,
 * timestamps from individual runs, or arbitrary values from a file. */
export function aggregateExport(history:TelemetryHistory){
  const r=history.report;
  return {schema:1 as const,windowDays:history.windowDays,files:history.files.length,unreadable:history.unreadable,pending:history.pending,
    runs:r?.runs??0,integrity:r?.totals??{complete:0,incomplete:0,invalid:0},
    models:r&&r.modelMetrics.includedRuns?{includedRuns:r.modelMetrics.includedRuns,excludedRuns:r.modelMetrics.excludedRuns,total:r.modelMetrics.total}:null,
    workflow:r&&r.workflowMetrics.coveredRuns?{coveredRuns:r.workflowMetrics.coveredRuns,legacyRuns:r.workflowMetrics.legacyRuns,
      excludedRuns:r.workflowMetrics.excludedRuns,gates:r.workflowMetrics.gates,tools:r.workflowMetrics.tools,
      connectors:r.workflowMetrics.connectors,tests:r.workflowMetrics.tests,verification:r.workflowMetrics.verification,
      requests:r.workflowMetrics.requests,noRequestRuns:r.workflowMetrics.noRequestRuns,nonzeroExit:r.workflowMetrics.nonzeroExit,
      cleanupFailed:r.workflowMetrics.cleanupFailed,cleanupUncertain:r.workflowMetrics.cleanupUncertain}:null};
}
type Gauge={name:string;unit:string;gauge:{dataPoints:{timeUnixNano:string;asInt:string}[]}};
/** OTLP HTTP/JSON gauges describe a bounded historical sample, not counters
 * that a collector may sum over repeated exports. */
export function buildOtlp(history:TelemetryHistory,now=Date.now()){
  if(!Number.isSafeInteger(now)||now<0)throw generic();
  const summary=aggregateExport(history),metrics:Gauge[]=[];
  const timeUnixNano=(BigInt(now)*1000000n).toString();
  const add=(name:string,value:number|null,unit='1')=>{
    if(value!==null&&Number.isSafeInteger(value)&&value>=0)
      metrics.push({name:'your_gear.sample.'+name,unit,gauge:{dataPoints:[{timeUnixNano,asInt:String(value)}]}});
  };
  add('window_days',summary.windowDays,'d');add('files',summary.files);add('unreadable_files',summary.unreadable);add('pending_files',summary.pending);add('runs',summary.runs);
  for(const [k,v] of Object.entries(summary.integrity))add('integrity.'+k,v);
  const model=summary.models;
  if(model){
    add('model.included_runs',model.includedRuns);add('model.excluded_runs',model.excludedRuns);
    const m=model.total;
    add('model.attempts',m.attempts);add('model.completed',m.completed);add('model.failed',m.failed);add('model.cancelled',m.cancelled);
    add('model.duration',m.durationMs,'ms');add('model.reported_tokens',m.reportedTokens,'{token}');add('model.total_tokens',m.totalTokens,'{token}');
    add('model.unknown_usage',m.unknownUsage);add('model.missing_usage_attempts',m.missingUsageAttempts);add('model.unknown_model_attempts',m.unknownModelAttempts);
  }
  const workflow=summary.workflow;
  if(workflow){
    add('workflow.covered_runs',workflow.coveredRuns);add('workflow.legacy_runs',workflow.legacyRuns);add('workflow.excluded_runs',workflow.excludedRuns);
    for(const [gate,row] of Object.entries(workflow.gates)){
      add('gate.'+gate+'.duration',row.durationMs,'ms');
      for(const [outcome,n] of Object.entries(row.outcomes))add('gate.'+gate+'.'+outcome,n);
    }
    for(const [tool,row] of Object.entries(workflow.tools))for(const [outcome,n] of Object.entries(row))add('tool.'+tool+'.'+outcome,n);
    // Connector operations and phases are separate denominators.
    for(const row of workflow.connectors.operations){
      const prefix='connector.'+row.connector+'.'+row.operation;
      add(prefix+'.count',row.count);add(prefix+'.duration',row.durationMs,'ms');
      for(const [outcome,n] of Object.entries(row.outcomes))if(n)add(prefix+'.'+outcome,n);
    }
    for(const [connector,row] of Object.entries(workflow.connectors.phases))for(const [phase,n] of Object.entries(row))if(n)add('connector_phase.'+connector+'.'+phase,n);
    for(const [status,n] of Object.entries(workflow.tests))add('test.'+status,n);
    for(const [status,n] of Object.entries(workflow.verification.outcomes))add('verification.'+status,n);
    add('verification.supported',workflow.verification.supported);add('verification.total',workflow.verification.total);
    for(const [status,n] of Object.entries(workflow.requests))add('request.'+status,n);
    add('request.no_status',workflow.noRequestRuns);add('request.nonzero_exit',workflow.nonzeroExit);
    add('request.cleanup_failed',workflow.cleanupFailed);add('request.cleanup_uncertain',workflow.cleanupUncertain);
  }
  const payload={resourceMetrics:[{resource:{attributes:[{key:'service.name',value:{stringValue:'your-gear'}}]},
    scopeMetrics:[{scope:{name:'your-gear.telemetry',version:'1'},metrics}]}]};
  if(Buffer.byteLength(JSON.stringify(payload))>MAX_PAYLOAD)throw new Error('La exportación supera 64 KiB; seleccioná un intervalo menor.');
  return payload;
}
export function parseOtlpEndpoint(value:string):URL{
  const invalid=()=>new Error('Destino OTLP inválido: usá HTTPS o HTTP literal 127.0.0.1, ruta /v1/metrics, sin credenciales, query ni fragmento.');
  if(typeof value!=='string'||value.length>512||/[\s\\\x00-\x1f\x7f]/.test(value))throw invalid();
  let url:URL;
  try{url=new URL(value);}catch{throw invalid();}
  if(value.includes('?')||value.includes('#')||url.username||url.password||url.search||url.hash||url.pathname!=='/v1/metrics'||url.href!==value&&url.href!==value.replace(/:443\//,'/').replace(/:80\//,'/'))throw invalid();
  if(url.protocol!=='https:'&&!(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&/^http:\/\/127\.0\.0\.1(?::[1-9][0-9]{0,4})?\/v1\/metrics$/.test(value)))throw invalid();
  return url;
}
function confirmedResponse(text:string):boolean{
  try{
    const value=JSON.parse(text);
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>k!=='partialSuccess'))return false;
    if(!Object.hasOwn(value,'partialSuccess'))return true;
    const p=value.partialSuccess;
    return !!p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).every(k=>['rejectedDataPoints','errorMessage'].includes(k))&&
      (p.rejectedDataPoints===undefined||p.rejectedDataPoints===0||p.rejectedDataPoints==='0')&&
      (p.errorMessage===undefined||p.errorMessage==='');
  }catch{return false;}
}
export async function sendOtlp(history:TelemetryHistory,endpoint:string,options:{interactive:boolean;signal:AbortSignal;approve:(preview:string)=>Promise<boolean>}){
  const url=parseOtlpEndpoint(endpoint);
  if(!options.interactive)throw new Error('La exportación OTLP requiere terminal interactiva.');
  if(options.signal.aborted)throw new Error('La exportación fue cancelada.');
  if(history.pending||history.unreadable||!history.report?.totals.complete||history.report.totals.incomplete||history.report.totals.invalid)throw new Error('La muestra no contiene exclusivamente ejecuciones completas y legibles.');
  // Construct once and send the exact bytes previewed; no model or subsequent file reads.
  const payload=buildOtlp(history);
  const body=JSON.stringify(payload);
  if(!await options.approve('enviar una única muestra agregada OTLP (sin autenticación ni reintentos) al destino '+url.href+
    '\nPayload exacto:\n'+body))return {status:'rejected' as const};
  if(options.signal.aborted)throw new Error('La exportación fue cancelada.');
  const signal=AbortSignal.any([options.signal,AbortSignal.timeout(10000)]);
  try{
    await new Promise<void>((resolve,reject)=>{
      const request=url.protocol==='https:'?httpsRequest:httpRequest;
      const req=request(url,{method:'POST',agent:false,signal,...(url.protocol==='https:'?{rejectUnauthorized:true}:{}),headers:{'content-type':'application/json',accept:'application/json','content-length':Buffer.byteLength(body)}},res=>{
        if(res.statusCode!==200||!/^application\/json(?:\s*;|$)/i.test(res.headers['content-type']??'')||
          res.headers['content-encoding']||Number(res.headers['content-length']??0)>MAX_RESPONSE){
          res.destroy();reject(generic());return;
        }
        const chunks:Buffer[]=[];let size=0;
        res.on('error',()=>reject(generic()));
        res.on('aborted',()=>reject(generic()));
        res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>MAX_RESPONSE){res.destroy();req.destroy();reject(generic());return;}chunks.push(chunk);});
        res.on('end',()=>{try{if(confirmedResponse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size))))resolve();else reject(generic());}catch{reject(generic());}});
      });
      req.on('error',()=>reject(generic()));req.end(body);
    });
  }catch{throw generic();}
  if(signal.aborted)throw generic();
  return {status:'sent' as const,metrics:payload.resourceMetrics[0].scopeMetrics[0].metrics.length};
}
