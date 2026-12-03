import { setTimeout as sleep } from 'node:timers/promises';
import { GearFailure } from './failure.ts';

export type ReasoningOperation = 'classifier' | 'planner' | 'verifier';
export const DEFAULT_RETRY_BASE_MS=500;
export const DEFAULT_RETRY_CAP_MS=5000;

/** Full jitter over a bounded exponential window, 1-indexed retry number. */
export function retryDelay(retry: number, base: number, cap: number, random:()=>number=Math.random): number {
  const upper=Math.min(cap,base*2**Math.max(0,retry-1));
  const fraction=random();
  if (!Number.isFinite(fraction)||fraction<0||fraction>=1) throw new Error('Jitter inválido.');
  return Math.floor(fraction*(upper+1));
}

export async function waitForRetry(ms:number,signal:AbortSignal):Promise<void>{
  if(signal.aborted) throw signal.reason;
  try{await sleep(ms,undefined,{signal});}
  catch(error){if(signal.aborted)throw signal.reason;throw error;}
}

/** SDK diagnostics may contain an actual transport code. Never infer retry
 * from prose, HTTP 429 (quota vs throttling), unknown status, or arbitrary throws.
 * Only all-known transient transport codes, no partial assistant content.
 */
const transientCodes=new Set(['ECONNRESET','ECONNREFUSED','EAI_AGAIN','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT','UND_ERR_SOCKET']);
function record(value:unknown):value is Record<string,unknown>{
  return typeof value==='object'&&value!==null&&!Array.isArray(value);
}
export function isTransientAssistantFailure(message:unknown):boolean{
  if(!record(message)||message.role!=='assistant'||message.stopReason!=='error'||
    !Array.isArray(message.content)||message.content.length!==0||
    !Array.isArray(message.diagnostics)||!message.diagnostics.length)return false;
  return message.diagnostics.every(d=>record(d)&&record(d.error)&&
    typeof d.error.code==='string'&&transientCodes.has(d.error.code));
}
export function isRetryableReasoningFailure(error:unknown):boolean{
  return error instanceof GearFailure&&error.code==='transient-provider-error';
}

/** Disable retry layers that Pi exposes, without changing user settings.
 * Provider adapters may have their own internal behavior; this is not a wire-call cap.
 */
export function controlledPiRetrySettings(){
  return {enabled:false,maxRetries:0,provider:{maxRetries:0}};
}
