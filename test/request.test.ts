import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequest, requestOutcome, taskRouteStatus, workflowOutcomeStatus, formatRequestOutcome } from '../src/request.ts';
import { createDirectRequest } from '../src/direct-request.ts';

test('identidad común inmutable por intento en las tres rutas', () => {
  const direct = createDirectRequest({ prompt: 'same', mode: 'memory' });
  const task = createRequest('task', 'same');
  const sdd = createRequest('sdd', 'same');
  assert.equal(new Set([direct.id, task.id, sdd.id]).size, 3);
  for (const request of [direct, task, sdd]) {
    assert.match(request.id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.ok(Object.isFrozen(request));
    assert.equal(request.prompt, 'same');
  }
  assert.throws(() => createRequest('task', '  '), /vacía/);
});

test('resultado conserva identidad y solo expone metadatos autorizados', () => {
  const request = createRequest('sdd', 'private prompt');
  const result = requestOutcome(request, 'blocked');
  assert.deepEqual(result, { requestId: request.id, route: 'sdd', status: 'blocked' });
  assert.ok(Object.isFrozen(result));
  const withPrivateData = { ...result, prompt: request.prompt, error: 'secret error' };
  assert.equal(formatRequestOutcome(withPrivateData), 'Your Gear request result: ' + JSON.stringify(result) + '\n');
});

test('revisión de ruta distingue aclaración, cancelación y bloqueo', () => {
  assert.equal(taskRouteStatus({ status: 'needs-clarification' }), 'needs-clarification');
  assert.equal(taskRouteStatus({ status: 'cancelled' }), 'cancelled');
  assert.equal(taskRouteStatus({ status: 'selected', route: 'simple', source: 'manual' }), 'blocked');
  assert.equal(taskRouteStatus({ status: 'selected', route: 'sdd', source: 'accepted' }), 'blocked');
  assert.equal(taskRouteStatus({ status: 'selected', route: 'task', source: 'accepted' }), undefined);
});

test('resultado de workflow nunca confunde ejecución con aceptación', () => {
  const execution = { status: 'awaiting-verification' as const, report: { summary: '', blockedCalls: 0, toolErrors: 0 } };
  assert.equal(workflowOutcomeStatus(execution), 'failed');
  for (const status of ['accepted', 'needs-review', 'inconclusive', 'cancelled'] as const) {
    assert.equal(workflowOutcomeStatus(execution, { status, criteria: [], evidence: [] }), status);
  }
  assert.equal(workflowOutcomeStatus({ status: 'blocked', reason: 'fixture' }), 'blocked');
  assert.equal(workflowOutcomeStatus({ status: 'cancelled', reason: 'fixture' }), 'cancelled');
  assert.equal(workflowOutcomeStatus({ status: 'blocked', reason: 'fixture' }, undefined, 'needs-clarification'), 'needs-clarification');
});

test('resultado registrado incluye workflowId sin agregar contenido de solicitud', () => {
  const request=createRequest('task','PRIVATE_PROMPT');
  const workflowId=createRequest('task','fixture').id;
  const outcome=requestOutcome(request,'accepted',workflowId);
  assert.deepEqual(outcome,{requestId:request.id,route:'task',status:'accepted',workflowId});
  assert.equal(formatRequestOutcome(outcome),'Your Gear request result: '+JSON.stringify(outcome)+'\n');
  assert.doesNotMatch(formatRequestOutcome(outcome),/PRIVATE_PROMPT/);
  assert.equal(Object.hasOwn(requestOutcome(request,'blocked'),'workflowId'),false);
});
