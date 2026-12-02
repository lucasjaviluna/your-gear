import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequestLifecycle, resolveRequestStatus } from '../src/request-lifecycle.ts';
import { createRequest, formatRequestOutcome, requestOutcome } from '../src/request.ts';

test('fases observadas mantienen identidad, no regresan ni exponen prompt', () => {
  const request = createRequest('auto','PRIVATE_PROMPT');
  const events: string[] = [];
  const lifecycle = createRequestLifecycle(request,text=>events.push(text));
  lifecycle.enter('classifying'); lifecycle.enter('route-review'); lifecycle.enter('route-review');
  lifecycle.enter('context-review'); lifecycle.enter('planning');
  assert.throws(()=>lifecycle.enter('classifying'),/Retroceso/);
  assert.equal(events.length,5);
  assert.ok(events.every(event=>event.includes(request.id) && !event.includes('PRIVATE_PROMPT')));
  assert.equal(lifecycle.summary('cancelled').lastPhase,'planning');
  assert.equal(lifecycle.summary('cancelled').partialWorkPossible,false);
});

test('respuesta directa interrumpida conserva indicador parcial sin contenido', () => {
  const request=createRequest('direct','fixture');
  const lifecycle=createRequestLifecycle(request,()=>{});
  lifecycle.enter('executing');
  lifecycle.markResponse('');
  assert.equal(lifecycle.summary('failed').responseStarted,false);
  lifecycle.markResponse('PRIVATE_RESPONSE');
  const cancelled=lifecycle.summary('cancelled');
  assert.equal(cancelled.partialResponse,true);
  assert.equal(cancelled.partialWorkPossible,true);
  assert.equal(lifecycle.summary('completed').partialResponse,false);
  assert.equal(lifecycle.summary('completed').partialWorkPossible,false);
  assert.doesNotMatch(JSON.stringify(cancelled),/PRIVATE_RESPONSE/);
});

test('workflow no verificado conserva riesgo de efectos aunque no emita respuesta', () => {
  const lifecycle=createRequestLifecycle(createRequest('task','fixture'),()=>{});
  lifecycle.enter('execution-review');
  assert.equal(lifecycle.summary('blocked').effectsMayHaveOccurred,false);
  lifecycle.enter('executing'); lifecycle.enter('verifying');
  for(const status of ['inconclusive','needs-review','failed','cancelled'] as const) {
    const summary=lifecycle.summary(status);
    assert.equal(summary.partialWorkPossible,true);
    assert.equal(summary.partialResponse,false);
  }
  assert.equal(lifecycle.summary('accepted').partialWorkPossible,false);
  assert.equal(lifecycle.summary('accepted').effectsMayHaveOccurred,true);
});

test('inspección externa SDD se considera riesgo conservador antes de ejecutar', () => {
  const lifecycle=createRequestLifecycle(createRequest('sdd','fixture'),()=>{});
  lifecycle.enter('context-review'); lifecycle.markPossibleEffects();
  assert.equal(lifecycle.summary('cancelled').partialWorkPossible,true);
});

test('recuperación y fallos de cierre se reportan sin importar permisos ni alterar aceptación', () => {
  const request=createRequest('task','fixture');
  const parent=createRequest('task','parent').id;
  const lifecycle=createRequestLifecycle(request,()=>{});
  lifecycle.linkRecovery(parent); lifecycle.markJournalUncertain();
  assert.equal(lifecycle.summary('failed').cleanupFailed,false);
  lifecycle.markCleanupFailure(true);
  const summary=lifecycle.summary('accepted');
  assert.equal(summary.cleanupFailed,true);
  assert.equal(summary.journalUncertain,true);
  assert.equal(summary.parentWorkflowId,parent);
  const withExtra={...summary,secret:'PRIVATE_MARKER'};
  const formatted=formatRequestOutcome(requestOutcome(request,'accepted'),withExtra);
  assert.match(formatted,/"status":"accepted"/);
  assert.match(formatted,/"cleanupFailed":true/);
  assert.doesNotMatch(formatted,/PRIVATE_MARKER/);
});

test('estado de ejecución determinado no se reescribe por cancelación tardía', () => {
  assert.equal(resolveRequestStatus(undefined,true),'cancelled');
  assert.equal(resolveRequestStatus(undefined,false),'failed');
  assert.equal(resolveRequestStatus('accepted',true),'accepted');
  assert.equal(resolveRequestStatus('cancelled',false),'cancelled');
});
