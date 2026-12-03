import { GearFailure } from './failure.ts';

/** Environment-only opt-in, no project override or implicit deadline for interactive users. */
export function readDeadlineMs(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9][0-9]{0,7}$/.test(value) || Number(value) > 86400000)
    throw new GearFailure('invalid-configuration', 'YOUR_GEAR_TIMEOUT_MS debe ser un entero entre 1 y 86400000.');
  return Number(value);
}

/** Cooperative deadline over the CLI operation including approvals. Not a hard kill.
 * The caller stops the clock when work settles, before cleanup.
 */
export function startDeadline(controller: AbortController, timeoutMs?: number): () => void {
  if (timeoutMs === undefined || controller.signal.aborted) return () => {};
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 86400000)
    throw new GearFailure('invalid-configuration', 'Límite de tiempo inválido.');
  const timer = setTimeout(() => {
    controller.abort(new GearFailure('deadline-exceeded', 'Se agotó el límite de tiempo de Your Gear.'));
  }, timeoutMs);
  timer.unref();
  return () => clearTimeout(timer);
}
