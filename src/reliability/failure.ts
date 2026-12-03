export type FailureCode = 'invalid-configuration' | 'authentication-required' | 'model-unavailable'
  | 'provider-error' | 'generation-limit' | 'deferred-response' | 'empty-response'
  | 'connector-unavailable' | 'approval-denied' | 'cancelled' | 'deadline-exceeded' | 'unknown';

const actions = {
  'invalid-configuration': 'review-configuration',
  'authentication-required': 'authenticate',
  'model-unavailable': 'review-model',
  'provider-error': 'inspect-provider',
  'generation-limit': 'reduce-scope',
  'deferred-response': 'inspect-provider',
  'empty-response': 'inspect-provider',
  'connector-unavailable': 'inspect-connector',
  'approval-denied': 'review-permissions',
  'cancelled': 'review-before-resuming',
  'deadline-exceeded': 'review-before-resuming',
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
    ? signal.reason instanceof GearFailure && signal.reason.code === 'deadline-exceeded' ? 'deadline-exceeded' : 'cancelled'
    : error instanceof GearFailure ? error.code : 'unknown';
  const code = Object.hasOwn(actions, candidate) ? candidate : 'unknown';
  return Object.freeze({ code, action: actions[code], automaticRetry: false as const });
}

export function formatFailure(error: unknown, signal?: AbortSignal): string {
  return 'Your Gear failure: ' + JSON.stringify(describeFailure(error, signal)) + '\n';
}

export function failureExitCode(signal: AbortSignal): number {
  return signal.aborted ? describeFailure(undefined, signal).code === 'deadline-exceeded' ? 124 : 130 : 1;
}
