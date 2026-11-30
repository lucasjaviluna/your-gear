import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { routes, summarize, validateCases } from '../scripts/classifier-evaluation.ts';

test('classifier evaluation fixture has 28 unique cases and balanced routes', () => {
  const cases = validateCases(JSON.parse(readFileSync(new URL('./fixtures/classifier-eval.json', import.meta.url), 'utf8')));
  assert.equal(cases.length, 28);
  for (const route of routes) assert.equal(cases.filter(item => item.expected === route).length, 7);
});

test('classifier evaluation rejects malformed or duplicate cases before model use', () => {
  const valid = { id: 'a', request: 'request', expected: 'simple' };
  for (const input of [[], null, [valid, valid], [{ ...valid, request: ' ' }], [{ ...valid, expected: 'other' }], [{ ...valid, id: '' }]]) {
    assert.throws(() => validateCases(input));
  }
});

test('metrics separate execution failures, risky routes and missed clarification', () => {
  const result = summarize([
    { expected: 'simple', actual: 'simple' },
    { expected: 'task', actual: 'simple' },
    { expected: 'sdd', actual: 'simple' },
    { expected: 'sdd', actual: 'task' },
    { expected: 'sdd', actual: 'clarify' },
    { expected: 'clarify', actual: 'task' },
    { expected: 'clarify', actual: null },
  ]);
  assert.equal(result.correct, 1);
  assert.equal(result.total, 7);
  assert.equal(result.failures, 1);
  assert.equal(result.riskyUnderclassifications, 2);
  assert.equal(result.taskUnderclassifications, 1);
  assert.equal(result.missedClarifications, 1);
  assert.equal(result.accuracy, 1 / 7);
  assert.deepEqual(result.byRoute.clarify, { total: 2, correct: 0, failures: 1 });
  assert.equal(summarize([]).accuracy, null);
});
