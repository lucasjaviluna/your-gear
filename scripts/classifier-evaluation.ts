export const routes = ['simple', 'task', 'sdd', 'clarify'] as const;
export type Route = typeof routes[number];
export type EvaluationCase = { id: string; request: string; expected: Route };
export type Outcome = { expected: Route; actual: Route | null };

export function isRoute(value: unknown): value is Route {
  return routes.some(route => route === value);
}

export function validateCases(value: unknown): EvaluationCase[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error('Fixture vacía o inválida.');
  const ids = new Set<string>();
  return value.map(item => {
    if (!item || typeof item.id !== 'string' || !item.id.trim() || ids.has(item.id) ||
        typeof item.request !== 'string' || !item.request.trim() || item.request.length > 20000 ||
        !isRoute(item.expected)) throw new Error('Caso inválido o ID duplicado.');
    ids.add(item.id);
    return { id: item.id, request: item.request, expected: item.expected };
  });
}

export function summarize(outcomes: readonly Outcome[]) {
  const byRoute = Object.fromEntries(routes.map(route => [route, {
    total: 0, correct: 0, failures: 0
  }])) as Record<Route, { total: number; correct: number; failures: number }>;
  let correct = 0, failures = 0, riskyUnderclassifications = 0;
  let missedClarifications = 0, taskUnderclassifications = 0;
  for (const { expected, actual } of outcomes) {
    const bucket = byRoute[expected];
    bucket.total++;
    if (actual === null) { failures++; bucket.failures++; continue; }
    if (actual === expected) { correct++; bucket.correct++; }
    if (expected === 'sdd' && (actual === 'simple' || actual === 'task')) riskyUnderclassifications++;
    if (expected === 'task' && actual === 'simple') taskUnderclassifications++;
    if (expected === 'clarify' && actual !== 'clarify') missedClarifications++;
  }
  return { correct, total: outcomes.length, failures, riskyUnderclassifications,
    taskUnderclassifications, missedClarifications, accuracy: outcomes.length ? correct / outcomes.length : null, byRoute };
}
