import { GearFailure } from './failure.ts';

export type ModelOperation = 'direct' | 'classifier' | 'planner' | 'executor' | 'verifier';
export type OperationLimits = Readonly<{ timeoutMs?: number; maxAttempts?: number }>;

function readLimit(value: string | undefined, name: string, max: number): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9][0-9]{0,7}$/.test(value) || Number(value) > max)
    throw new GearFailure('invalid-configuration', name + ' debe ser un entero entre 1 y ' + max + '.');
  return Number(value);
}

export function readOperationLimits(env: NodeJS.ProcessEnv): OperationLimits {
  return Object.freeze({
    timeoutMs: readLimit(env.YOUR_GEAR_OPERATION_TIMEOUT_MS,'YOUR_GEAR_OPERATION_TIMEOUT_MS',86400000),
    maxAttempts: readLimit(env.YOUR_GEAR_MAX_MODEL_ATTEMPTS,'YOUR_GEAR_MAX_MODEL_ATTEMPTS',1000),
  });
}

/** One budget per CLI invocation, shared across auto handoffs.
 * Counts SDK prompt invocations, not HTTP calls, tokens or SDK-internal retries.
 * A timeout aborts the root signal so tool gates and interactive approvals stop too.
 */
export function createOperationBudget(controller: AbortController, limits: OperationLimits,
  emit: (text: string) => void = () => {}) {
  for (const [value,max] of [[limits.timeoutMs,86400000],[limits.maxAttempts,1000]] as const) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 1 || value > max))
      throw new GearFailure('invalid-configuration','Límite de operación inválido.');
  }
  const configured=Object.freeze({timeoutMs:limits.timeoutMs,maxAttempts:limits.maxAttempts});
  let attempts=0, active=false;
  const counts: Record<ModelOperation,number> = {direct:0,classifier:0,planner:0,executor:0,verifier:0};
  const report = (event: object) => {
    try { emit('Your Gear operation: ' + JSON.stringify(event) + '\n'); } catch { /* observation only */ }
  };
  const check = () => {
    if (controller.signal.aborted)
      throw controller.signal.reason instanceof GearFailure ? controller.signal.reason : new GearFailure('cancelled','La ejecución fue cancelada.');
  };
  return {
    async run<T>(operation: ModelOperation, action: () => Promise<T>): Promise<T> {
      check();
      if (active) throw new GearFailure('unknown','Las operaciones de modelo deben ser secuenciales.');
      if (configured.maxAttempts !== undefined && attempts >= configured.maxAttempts) {
        const failure=new GearFailure('attempt-budget-exceeded','Se agotó el presupuesto de intentos de modelo.');
        controller.abort(failure);
        report({operation,status:'budget-exhausted',attempts});
        throw failure;
      }
      active=true;
      attempts++; counts[operation]++;
      const attempt=attempts;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        report({operation,attempt,status:'started'});
        if (configured.timeoutMs !== undefined) {
          timer=setTimeout(()=>controller.abort(new GearFailure('deadline-exceeded','Se agotó el límite de tiempo de la operación de modelo.')),configured.timeoutMs);
          timer.unref();
        }
        check();
        const result=await action();
        check();
        report({operation,attempt,status:'completed'});
        return result;
      } catch(error) {
        report({operation,attempt,status:controller.signal.aborted?'cancelled':'failed'});
        check();
        throw error;
      } finally {
        if(timer!==undefined)clearTimeout(timer);
        active=false;
      }
    },
    summary() { return Object.freeze({attempts,counts:{...counts},...configured}); },
  };
}
export type OperationBudget = ReturnType<typeof createOperationBudget>;
