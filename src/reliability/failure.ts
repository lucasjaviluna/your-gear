export type FailureCode = 'invalid-configuration' | 'authentication-required' | 'model-unavailable'
  | 'provider-error' | 'transient-provider-error' | 'generation-limit' | 'deferred-response' | 'empty-response'
  | 'connector-unavailable' | 'approval-denied' | 'cancelled' | 'deadline-exceeded' | 'attempt-budget-exceeded' | 'consumption-budget-exceeded' | 'usage-unavailable' | 'workspace-busy' | 'workspace-lock-uncertain' | 'unknown';

const actions = {
  'invalid-configuration': 'review-configuration',
  'authentication-required': 'authenticate',
  'model-unavailable': 'review-model',
  'provider-error': 'inspect-provider',
  'transient-provider-error': 'inspect-provider',
  'generation-limit': 'reduce-scope',
  'deferred-response': 'inspect-provider',
  'empty-response': 'inspect-provider',
  'connector-unavailable': 'inspect-connector',
  'approval-denied': 'review-permissions',
  'cancelled': 'review-before-resuming',
  'deadline-exceeded': 'review-before-resuming',
  'attempt-budget-exceeded': 'review-before-resuming',
  'consumption-budget-exceeded': 'review-before-resuming',
  'usage-unavailable': 'review-before-resuming',
  'workspace-busy': 'inspect-workspace-lock',
  'workspace-lock-uncertain': 'inspect-workspace-lock',
  'unknown': 'inspect-failure',
} as const;

export class GearFailure extends Error {
  readonly code: FailureCode;
  constructor(code: FailureCode, message: string) {
    super(message);
    this.name = 'GearFailure';
    this.code = code;
  }
}

/** No inference from provider prose, arbitrary error.code, or untrusted messages.
 * Unknown failures are deliberately not classified as transient.
 */
export function describeFailure(error: unknown, signal?: AbortSignal) {
  const candidate = signal?.aborted
    ? signal.reason instanceof GearFailure && (signal.reason.code === 'deadline-exceeded' || signal.reason.code === 'attempt-budget-exceeded' || signal.reason.code === 'consumption-budget-exceeded' || signal.reason.code === 'usage-unavailable') ? signal.reason.code : 'cancelled'
    : error instanceof GearFailure ? error.code : 'unknown';
  const code = Object.hasOwn(actions, candidate) ? candidate : 'unknown';
  return Object.freeze({ code, action: actions[code], automaticRetry: false as const });
}

export function formatFailure(error: unknown, signal?: AbortSignal): string {
  return 'Your Gear failure: ' + JSON.stringify(describeFailure(error, signal)) + '\n';
}

export function failureExitCode(signal: AbortSignal): number {
  if (!signal.aborted) return 1;
  const code=describeFailure(undefined,signal).code;
  return code==='deadline-exceeded'?124:code==='cancelled'?130:1;
}
