import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { routes, summarize, validateCases, observeCase, evaluationReport } from '../scripts/classifier-evaluation.ts';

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

test('classifier evidence records only selected model and route, not raw logs or prompt',()=>{
  const item={id:'fixture',request:'PRIVATE_PROMPT',expected:'task' as const};
  const good={status:0,stdout:JSON.stringify({source:'llm',recommendedRoute:'task',reasons:['PRIVATE_OUTPUT']}),stderr:'Your Gear: openai/gpt-test (pi-subscription)\nPRIVATE_LOG'};
  const row=observeCase(item,good,12);
  assert.deepEqual(row,{id:'fixture',expected:'task',actual:'task',model:{provider:'openai',modelId:'gpt-test',authMode:'pi-subscription'},elapsedMs:12});
  assert.doesNotMatch(JSON.stringify(row),/PRIVATE_/);
  for(const invalid of [
    {...good,status:1},
    {...good,stdout:'not JSON'},
    {...good,stdout:JSON.stringify({recommendedRoute:'task'})},
    {...good,stderr:''},
    {...good,stderr:good.stderr+'\nYour Gear: openai/other (pi-subscription)'},
  ])assert.equal(observeCase(item,invalid,12).actual,null);
});
test('expanded evidence requires exact ordered 28 cases, all correct and consistent model',()=>{
  const cases=validateCases(JSON.parse(readFileSync(new URL('./fixtures/classifier-eval.json',import.meta.url),'utf8')));
  const candidate={version:'0.1.0-rc.1',entrySha256:'a'.repeat(64),fixtureSha256:'b'.repeat(64),nodeVersion:'22.23.2',platform:'win32',arch:'x64'};
  const observations=cases.map(item=>observeCase(item,{status:0,stdout:JSON.stringify({source:'llm',recommendedRoute:item.expected}),stderr:'Your Gear: openai/gpt-test (pi-subscription)'},1));
  assert.equal(evaluationReport(cases,observations,candidate).status,'passed');
  const mixed=observations.map((row,i)=>i===0?{...row,model:{provider:'openai',modelId:'different',authMode:'pi-subscription' as const}}:row);
  assert.equal(evaluationReport(cases,mixed,candidate).status,'needs-review');
  assert.equal(evaluationReport(cases,mixed,candidate).model,null);
  assert.equal(evaluationReport(cases,observations.map((row,i)=>i===0?{...row,actual:null}:row),candidate).status,'needs-review');
  assert.throws(()=>evaluationReport(cases,observations.slice(0,12),candidate));
  assert.throws(()=>evaluationReport(cases,[...observations].reverse(),candidate));
});
