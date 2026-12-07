import {composeSystemPrompt} from './capability-composition.ts';
import type { DocumentSnapshot } from './rag/context.ts';
import type { RecallSnapshot } from './memory/recall.ts';
import type { SelectedModel } from './telemetry/model-identity.ts';
import type { OperationBudget } from './reliability/operation-budget.ts';
import { generatePlan, PLANNER_SYSTEM_PROMPT } from './plan.ts';
import type { ContextSnapshot } from './context-engine.ts';
import type { Assessment } from './assessment.ts';
import { createToolFreeSession, runToolFreeSession } from './tool-free-agent.ts';

export function createPlannerSession(options: Parameters<typeof createToolFreeSession>[0],recall?:RecallSnapshot,documents?:DocumentSnapshot) {
  return createToolFreeSession(options, composeSystemPrompt(PLANNER_SYSTEM_PROMPT,'planner',{recall,documents}));
}

export function planWithSession(session: Awaited<ReturnType<typeof createPlannerSession>>, request: string, assessment: Assessment, signal: AbortSignal, context?: ContextSnapshot, verificationTests?: readonly string[], budget?: OperationBudget, recall?: RecallSnapshot, documents?:DocumentSnapshot, model?:SelectedModel) {
  return runToolFreeSession(session, complete => generatePlan(request, assessment, complete, signal, context, verificationTests, recall,documents), signal, budget, 'planner',model);
}
