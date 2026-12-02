import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessTask, type TaskRoute } from '../src/assessment.ts';
import { runAutoRequest } from '../src/auto-request.ts';
import { createRequest } from '../src/request.ts';
import type { DirectRequest } from '../src/direct-request.ts';

function fixture(route: TaskRoute, answer = 's') {
  const request = createRequest('auto', 'PRIVATE_PROMPT');
  const controller = new AbortController();
  const events: string[] = [];
  const directRequests: DirectRequest[] = [];
  const ports = {
    signal: controller.signal,
    classify: (prompt: string) => assessTask(prompt, async payload => {
      events.push('classify');
      assert.deepEqual(JSON.parse(payload), { request: request.prompt });
      return JSON.stringify({ recommendedRoute: route, confidence: 'high', reasons: ['fixture'],
        affectedAreas: [], unknowns: route === 'clarify' ? ['missing'] : [] });
    }, controller.signal),
    ask: async (description: string) => {
      events.push('review');
      assert.match(description, /no ejecuta la tarea ni autoriza herramientas/);
      return answer;
    },
    executeDirect: async (direct: DirectRequest) => {
      events.push('direct');
      directRequests.push(direct);
    },
  };
  return { request, controller, events, directRequests, ports };
}

test('simple confirmada delega exactamente una vez con el mismo UUID y sin extensiones', async () => {
  const f = fixture('simple');
  const result = await runAutoRequest(f.request, f.ports);
  assert.equal(result.status, 'completed');
  assert.deepEqual(f.events, ['classify', 'review', 'direct']);
  assert.deepEqual(f.directRequests, [{ id: f.request.id, route: 'direct', prompt: f.request.prompt, mode: 'memory' }]);
});

test('task, SDD y reducción manual a simple quedan bloqueadas sin ejecución', async () => {
  for (const route of ['task', 'sdd'] as const) {
    for (const answer of ['s', 'simple']) {
      const f = fixture(route, answer);
      assert.equal((await runAutoRequest(f.request, f.ports)).status, 'blocked');
      assert.deepEqual(f.events, ['classify', 'review']);
    }
  }
});

test('rechazo y aclaración nunca ejecutan; clarify no puede sustituirse por simple', async () => {
  for (const [route, answer, expected] of [
    ['simple', 'n', 'cancelled'], ['simple', 'clarify', 'needs-clarification'],
    ['clarify', 's', 'needs-clarification'], ['clarify', 'simple', 'cancelled'],
    ['simple', 'task', 'blocked'], ['simple', 'sdd', 'blocked'],
  ] as const) {
    const f = fixture(route, answer);
    assert.equal((await runAutoRequest(f.request, f.ports)).status, expected);
    assert.deepEqual(f.events, ['classify', 'review']);
  }
});

test('evaluación inválida o fallo de modelo no activa fallback ni revisión', async () => {
  const f = fixture('simple');
  await assert.rejects(runAutoRequest(f.request, { ...f.ports,
    classify: prompt => assessTask(prompt, async () => 'invalid', f.controller.signal),
  }), /evaluación inválida/);
  await assert.rejects(runAutoRequest(f.request, { ...f.ports,
    classify: async () => { throw new Error('fixture provider'); },
  }), /fixture provider/);
  assert.deepEqual(f.events, []);
});

test('cancelación antes de clasificar o durante la revisión impide ejecución', async () => {
  const prior = fixture('simple');
  prior.controller.abort();
  await assert.rejects(runAutoRequest(prior.request, prior.ports), /cancelada/);
  assert.deepEqual(prior.events, []);
  const during = fixture('simple');
  await assert.rejects(runAutoRequest(during.request, { ...during.ports, ask: async () => {
    during.controller.abort(); return 's';
  } }), /cancelada/);
  assert.deepEqual(during.events, ['classify']);
});

test('error del ejecutor directo se propaga sin reintentar ni afirmar éxito', async () => {
  const f = fixture('simple');
  let attempts = 0;
  await assert.rejects(runAutoRequest(f.request, { ...f.ports, executeDirect: async () => {
    attempts++; throw new Error('fixture execution');
  } }), /fixture execution/);
  assert.equal(attempts, 1);
});
