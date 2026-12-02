import { randomUUID } from 'node:crypto';
import type { Terminal } from './workflow-journal.ts';
import type { LifecycleSummary } from './request-lifecycle.ts';
import type { RouteDecision } from './route-review.ts';
import type { ExecutionOutcome } from './task-orchestrator.ts';
import type { VerificationResult } from './verification.ts';

export type RequestRoute = 'direct' | 'task' | 'sdd' | 'auto';
export type RequestIdentity<R extends RequestRoute = RequestRoute> = Readonly<{ id: string; route: R }>;
export type Request<R extends RequestRoute = RequestRoute> = RequestIdentity<R> & Readonly<{ prompt: string }>;
export type WorkflowStatus = Terminal | 'needs-clarification';
export type RequestStatus = WorkflowStatus | 'completed';
export type RequestOutcome<R extends RequestRoute = RequestRoute, S extends RequestStatus = RequestStatus> =
  Readonly<{ requestId: string; route: R; status: S; workflowId?: string }>;

export function createRequest<R extends RequestRoute>(route: R, prompt: string): Request<R> {
  if (!prompt.trim()) throw new Error('La solicitud no puede estar vacía.');
  return Object.freeze({ id: randomUUID(), route, prompt });
}

export function requestOutcome<R extends RequestRoute, S extends RequestStatus>(
  request: RequestIdentity<R>, status: S, workflowId?: string,
): RequestOutcome<R, S> {
  return Object.freeze({ requestId: request.id, route: request.route, status, ...(workflowId ? { workflowId } : {}) });
}

/** A recommendation is not authorization; only a task selection proceeds. */
export function taskRouteStatus(decision: RouteDecision): 'cancelled' | 'needs-clarification' | 'blocked' | undefined {
  if (decision.status !== 'selected') return decision.status;
  return decision.route === 'task' ? undefined : 'blocked';
}

/** Acceptance can only come from the existing verifier, never from executor completion. */
export function workflowOutcomeStatus(execution: ExecutionOutcome, verification?: VerificationResult,
  planStatus?: 'approved' | 'cancelled' | 'needs-clarification'): WorkflowStatus {
  if (planStatus === 'cancelled' || planStatus === 'needs-clarification') return planStatus;
  if (execution.status !== 'awaiting-verification') return execution.status;
  return verification?.status ?? 'failed';
}

/** Deliberately whitelist metadata; prompts, error text and tool results are never included. */
export function formatRequestOutcome(result: RequestOutcome, lifecycle?: LifecycleSummary): string {
  const { requestId, route, status, workflowId } = result;
  const observation = lifecycle && { lastPhase: lifecycle.lastPhase, responseStarted: lifecycle.responseStarted,
    partialResponse: lifecycle.partialResponse, effectsMayHaveOccurred: lifecycle.effectsMayHaveOccurred,
    partialWorkPossible: lifecycle.partialWorkPossible, cleanupFailed: lifecycle.cleanupFailed,
    journalUncertain: lifecycle.journalUncertain, ...(lifecycle.parentWorkflowId ? { parentWorkflowId: lifecycle.parentWorkflowId } : {}) };
  return 'Your Gear request result: ' + JSON.stringify({ requestId, route, status, ...(workflowId ? { workflowId } : {}),
    ...(observation ? { lifecycle: observation } : {}) }) + '\n';
}
