import { GearFailure,describeFailure,type FailureCode } from './failure.ts';
import { DEFAULT_RETRY_BASE_MS, DEFAULT_RETRY_CAP_MS, isRetryableReasoningFailure, retryDelay, waitForRetry, type ReasoningOperation } from './retry.ts';
import { reportedUsage } from './usage.ts';
import {parseSelectedModel,type SelectedModel,type AttemptUsage} from '../telemetry/model-identity.ts';

export type ModelOperation = 'direct' | ReasoningOperation | 'executor';
export type OperationObservation =
  | {operation:ModelOperation;status:'started';attempt:number;model?:SelectedModel}
  | {operation:ModelOperation;status:'completed'|'failed'|'cancelled';attempt:number;durationMs:number;failureCode?:FailureCode;usage?:AttemptUsage}
  | {operation:ModelOperation;status:'budget-exhausted';attempts:number}
  | {operation:ModelOperation;status:'retry-scheduled';retry:number;delayMs:number};
export type OperationLimits = Readonly<{ timeoutMs?: number; maxAttempts?: number; maxRetries?:number; retryBaseMs?:number; retryCapMs?:number; maxReportedTokens?:number }>;

function readLimit(value: string | undefined, name: string, max: number, min=1): number | undefined {
  if (value === undefined) return undefined;
  if (!/^(0|[1-9][0-9]{0,7})$/.test(value) || Number(value) > max || Number(value)<min)
    throw new GearFailure('invalid-configuration', name + ' debe ser un entero entre '+min+' y ' + max + '.');
  return Number(value);
}

export function readOperationLimits(env: NodeJS.ProcessEnv): OperationLimits {
  const retries=readLimit(env.YOUR_GEAR_MAX_RETRIES,'YOUR_GEAR_MAX_RETRIES',5,0);
  const base=readLimit(env.YOUR_GEAR_RETRY_BASE_MS,'YOUR_GEAR_RETRY_BASE_MS',60000);
  const cap=readLimit(env.YOUR_GEAR_RETRY_CAP_MS,'YOUR_GEAR_RETRY_CAP_MS',60000);
  const tokens=readLimit(env.YOUR_GEAR_MAX_REPORTED_TOKENS,'YOUR_GEAR_MAX_REPORTED_TOKENS',99999999);
  const limits=Object.freeze({
    timeoutMs: readLimit(env.YOUR_GEAR_OPERATION_TIMEOUT_MS,'YOUR_GEAR_OPERATION_TIMEOUT_MS',86400000),
    maxAttempts: readLimit(env.YOUR_GEAR_MAX_MODEL_ATTEMPTS,'YOUR_GEAR_MAX_MODEL_ATTEMPTS',1000),
    ...(retries===undefined?{}:{maxRetries:retries}), ...(base===undefined?{}:{retryBaseMs:base}),
    ...(cap===undefined?{}:{retryCapMs:cap}), ...(tokens===undefined?{}:{maxReportedTokens:tokens}),
  });
  validateLimits(limits);
  return limits;
}
function validateLimits(limits:OperationLimits){
  for (const [value,max,min] of [[limits.timeoutMs,86400000,1],[limits.maxAttempts,1000,1],
    [limits.maxRetries,5,0],[limits.retryBaseMs,60000,1],[limits.retryCapMs,60000,1],[limits.maxReportedTokens,99999999,1]] as const) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < min || value > max))
      throw new GearFailure('invalid-configuration','Límite de operación inválido.');
  }
  if((limits.retryBaseMs??DEFAULT_RETRY_BASE_MS)>(limits.retryCapMs??DEFAULT_RETRY_CAP_MS))
    throw new GearFailure('invalid-configuration','YOUR_GEAR_RETRY_BASE_MS no puede superar YOUR_GEAR_RETRY_CAP_MS.');
}

/** One budget per CLI invocation, shared across auto handoffs. Counts SDK
 * prompts, retries scheduled by Gear and reported usage, not wire requests.
 */
export function createOperationBudget(controller: AbortController, limits: OperationLimits,
  emit: (text: string) => void = () => {}, observe?: (event:OperationObservation)=>void) {
  validateLimits(limits);
  const configured=Object.freeze({timeoutMs:limits.timeoutMs,maxAttempts:limits.maxAttempts,
    maxRetries:limits.maxRetries??0,retryBaseMs:limits.retryBaseMs??DEFAULT_RETRY_BASE_MS,
    retryCapMs:limits.retryCapMs??DEFAULT_RETRY_CAP_MS,maxReportedTokens:limits.maxReportedTokens});
  let attempts=0, active=false, reasoningActive=false, retries=0, reportedTokens=0, unknownUsage=0, messages=0, observed=false;
  const counts: Record<ModelOperation,number> = {direct:0,classifier:0,planner:0,executor:0,verifier:0};
  const report = (event: OperationObservation) => {
    try { const legacy={...event}; if('model' in legacy)delete legacy.model; if('usage' in legacy)delete legacy.usage; emit('Your Gear operation: ' + JSON.stringify(legacy) + '\n'); } catch { /* observation only */ }
    try{observe?.(Object.freeze({...event}));}catch{/* observation only */}
  };
  const check = () => {
    if (controller.signal.aborted)
      throw controller.signal.reason instanceof GearFailure ? controller.signal.reason : new GearFailure('cancelled','La ejecución fue cancelada.');
  };
  const usageUnavailable=()=>{
    unknownUsage++;
    if(configured.maxReportedTokens!==undefined)controller.abort(new GearFailure('usage-unavailable','No se pudo verificar el consumo de tokens reportado.'));
  };
  const attemptAvailable=()=>configured.maxAttempts===undefined||attempts<configured.maxAttempts;
  return {
    /** Call from a session subscription; ignore events outside an owned prompt. */
    observe(event:unknown){
      if(!active)return;
      const usage=reportedUsage(event);
      if(usage===undefined)return;
      observed=true;messages++;
      if(usage==='unknown'||!Number.isSafeInteger(reportedTokens+usage)){usageUnavailable();return;}
      reportedTokens+=usage;
      if(configured.maxReportedTokens!==undefined&&reportedTokens>=configured.maxReportedTokens)
        controller.abort(new GearFailure('consumption-budget-exceeded','Se alcanzó el presupuesto de tokens reportados.'));
    },
    async run<T>(operation: ModelOperation, action: () => Promise<T>, model?:SelectedModel): Promise<T> {
      check();
      if (active) throw new GearFailure('unknown','Las operaciones de modelo deben ser secuenciales.');
      if (!attemptAvailable()) {
        const failure=new GearFailure('attempt-budget-exceeded','Se agotó el presupuesto de intentos de modelo.');
        controller.abort(failure);
        report({operation,status:'budget-exhausted',attempts});
        throw failure;
      }
      active=true;observed=false;
      attempts++; counts[operation]++;
      const attempt=attempts,startedAt=performance.now();
      const identity=parseSelectedModel(model),before={reportedTokens,unknownUsage,messages};
      const usage=()=>Object.freeze({reportedTokens:reportedTokens-before.reportedTokens,unknownUsage:unknownUsage-before.unknownUsage,messages:messages-before.messages});
      const durationMs=()=>Math.max(0,Math.round(performance.now()-startedAt));
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        report({operation,attempt,status:'started',...(identity?{model:identity}:{})});
        if (configured.timeoutMs !== undefined) {
          timer=setTimeout(()=>controller.abort(new GearFailure('deadline-exceeded','Se agotó el límite de tiempo de la operación de modelo.')),configured.timeoutMs);
          timer.unref();
        }
        check();
        const result=await action();
        if(!observed){observed=true;usageUnavailable();}
        check();
        report({operation,attempt,status:'completed',durationMs:durationMs(),usage:usage()});
        return result;
      } catch(error) {
        if(!observed){observed=true;usageUnavailable();}
        report({operation,attempt,status:controller.signal.aborted?'cancelled':'failed',durationMs:durationMs(),failureCode:describeFailure(error,controller.signal).code,usage:usage()});
        check();
        throw error;
      } finally {
        if(timer!==undefined)clearTimeout(timer);
        active=false;
      }
    },
    /** The caller constructs and disposes a fresh tool-free session on each attempt.
     * No whole-workflow retry, no executor/direct retry, no replay of approvals.
     */
    async retry<T>(operation:ReasoningOperation, action:()=>Promise<T>):Promise<T>{
      check();
      if(!['classifier','planner','verifier'].includes(operation)||reasoningActive||active)
        throw new GearFailure('unknown','Retry solo admite razonamiento secuencial sin herramientas.');
      reasoningActive=true;
      let localRetries=0;
      try{
        for(;;){
          check();
          const before=counts[operation];
          try{return await action();}
          catch(error){
            check();
            if(!isRetryableReasoningFailure(error)||counts[operation]!==before+1||
              retries>=configured.maxRetries||!attemptAvailable())throw error;
            const delayMs=retryDelay(localRetries+1,configured.retryBaseMs,configured.retryCapMs);
            localRetries++;retries++;
            report({operation,status:'retry-scheduled',retry:retries,delayMs});
            await waitForRetry(delayMs,controller.signal);
          }
        }
      }finally{reasoningActive=false;}
    },
    summary() { return Object.freeze({attempts,counts:{...counts},retries,reportedTokens,unknownUsage,messages,...configured}); },
  };
}
export type OperationBudget = ReturnType<typeof createOperationBudget>;
