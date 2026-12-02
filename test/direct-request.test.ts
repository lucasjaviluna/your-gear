import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDirectRequest, runDirectRequest } from '../src/direct-request.ts';

test('cada solicitud directa tiene identidad propia, sin modificar el prompt', () => {
  const input = { prompt: 'Respondé hola', mode: 'memory' as const };
  const first = createDirectRequest(input);
  const second = createDirectRequest(input);
  assert.match(first.id, /^[a-f0-9-]{36}$/);
  assert.notEqual(first.id, second.id);
  assert.equal(first.prompt, input.prompt);
  assert.equal(first.route, 'direct');
  assert.equal(first.mode, 'memory');
  assert.ok(Object.isFrozen(first));
  assert.throws(() => createDirectRequest({ ...input, prompt: '  ' }), /vacía/);
});

const options = { cwd: process.cwd(), agentDir: process.cwd() };

function ports(signal: AbortSignal) {
  return {
    signal, interactive: false,
    approve: async () => { assert.fail('No debe pedir autorización'); },
    output: () => { assert.fail('No debe emitir respuesta'); },
    diagnostic: () => { assert.fail('No debe emitir diagnóstico'); },
  };
}

test('cancelación previa devuelve identidad y no inicializa el runtime', async () => {
  const controller = new AbortController();
  controller.abort();
  const request = createDirectRequest({ prompt: 'hola', mode: 'memory' });
  const result = await runDirectRequest(request, options, ports(controller.signal));
  assert.equal(result.requestId, request.id);
  assert.equal(result.status, 'cancelled');
});

test('MCP no interactivo falla antes de leer configuración o iniciar el runtime', async () => {
  const request = createDirectRequest({ prompt: 'hola', mode: 'memory', mcpName: 'fixture' });
  const result = await runDirectRequest(request, options, ports(new AbortController().signal));
  assert.equal(result.requestId, request.id);
  assert.equal(result.status, 'failed');
  if (result.status !== 'completed') assert.match(String(result.error), /terminal interactiva/);
});
