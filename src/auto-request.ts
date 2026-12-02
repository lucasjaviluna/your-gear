import type { Assessment } from './assessment.ts';
import type { DirectRequest } from './direct-request.ts';
import type { Request } from './request.ts';
import { reviewRoute, type RouteDecision } from './route-review.ts';

type AutoPorts = {
  signal: AbortSignal;
  classify: (prompt: string) => Promise<Assessment>;
  ask: (description: string) => Promise<string>;
  executeDirect: (request: DirectRequest) => Promise<void>;
};
type AutoResult =
  | { status: 'completed'; assessment: Assessment; decision: RouteDecision }
  | { status: 'blocked' | 'needs-clarification' | 'cancelled'; assessment: Assessment; decision: RouteDecision; reason: string };

/** Initial unified entry: only an explicitly reviewed simple recommendation is executable.
 * Route selection is not a tool approval. All effects belong to the existing direct boundary.
 */
export async function runAutoRequest(request: Request<'auto'>, ports: AutoPorts): Promise<AutoResult> {
  const check = () => { if (ports.signal.aborted) throw new Error('La ejecución fue cancelada.'); };
  check();
  const assessment = await ports.classify(request.prompt);
  check();
  const decision = await reviewRoute(assessment, ports.ask, ports.signal);
  check();
  if (decision.status !== 'selected') {
    return { status: decision.status, assessment, decision,
      reason: decision.status === 'cancelled' ? 'Ruta no autorizada.' : 'Aclaración necesaria; no se ejecutó la solicitud.' };
  }
  if (decision.route !== 'simple') {
    return { status: 'blocked', assessment, decision, reason: decision.route === 'task'
      ? 'Task automática aún no disponible. Usá --run-task con contexto y --verify-test explícitos.'
      : 'SDD automática aún no disponible. Usá openspec run con change, contexto, escritura y pruebas explícitos.' };
  }
  if (assessment.recommendedRoute !== 'simple') {
    return { status: 'blocked', assessment, decision, reason: 'No se permite reducir una recomendación task/SDD a ejecución directa en --auto.' };
  }
  const direct: DirectRequest = Object.freeze({ id: request.id, prompt: request.prompt, route: 'direct', mode: 'memory' });
  await ports.executeDirect(direct);
  check();
  return { status: 'completed', assessment, decision };
}
