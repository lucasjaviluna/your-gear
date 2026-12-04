import type { RequestIdentity, RequestStatus } from './request.ts';

const phases = ['preparing','classifying','route-review','context-review','planning','plan-review',
  'execution-review','executing','verifying'] as const;
export type RequestPhase = typeof phases[number];
export type LifecycleSummary = Readonly<{
  lastPhase: RequestPhase;
  responseStarted: boolean;
  partialResponse: boolean;
  effectsMayHaveOccurred: boolean;
  partialWorkPossible: boolean;
  cleanupFailed: boolean;
  journalUncertain: boolean;
  parentWorkflowId?: string;
}>;

/** In-process observation only: neither phases nor flags grant authority or prove an effect. */
export function createRequestLifecycle(request: RequestIdentity, emit: (text: string) => void, observe?: (phase:RequestPhase)=>void) {
  let phase: RequestPhase = 'preparing';
  let responseStarted = false, effectsMayHaveOccurred = false, cleanupFailed = false, journalUncertain = false;
  let parentWorkflowId: string | undefined;
  const report = () => {
    emit('Your Gear request phase: ' + JSON.stringify({ requestId: request.id, phase }) + '\n');
    try{observe?.(phase);}catch{/* observation only */}
  };
  report();
  return {
    enter(next: RequestPhase) {
      if (next === phase) return;
      if (phases.indexOf(next) < phases.indexOf(phase)) throw new Error('Retroceso de fase de solicitud inválido.');
      phase = next;
      if (next === 'executing' || next === 'verifying') effectsMayHaveOccurred = true;
      report();
    },
    // External OpenSpec inspection can have effects even before the executor.
    markPossibleEffects() { effectsMayHaveOccurred = true; },
    markResponse(text: string) { if (text.length > 0) responseStarted = true; },
    markCleanupFailure(journal = false) { cleanupFailed = true; if (journal) journalUncertain = true; },
    markJournalUncertain() { journalUncertain = true; },
    linkRecovery(parentId: string) { parentWorkflowId = parentId; },
    summary(status: RequestStatus): LifecycleSummary {
      const success = status === 'completed' || status === 'accepted';
      return Object.freeze({ lastPhase: phase, responseStarted, partialResponse: responseStarted && !success,
        effectsMayHaveOccurred, partialWorkPossible: effectsMayHaveOccurred && !success,
        cleanupFailed, journalUncertain, ...(parentWorkflowId ? { parentWorkflowId } : {}) });
    },
  };
}
export type RequestLifecycle = ReturnType<typeof createRequestLifecycle>;

/** Do not replace an already determined outcome merely because cleanup was interrupted. */
export function resolveRequestStatus(status: RequestStatus | undefined, aborted: boolean): RequestStatus {
  return status ?? (aborted ? 'cancelled' : 'failed');
}
