import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planningEvaluation, readPlanningEvaluation, comparePlanning, PLANNING_EVAL_PREFIX } from '../src/context-evaluation.ts';

const input={request:'PRIVATE REQUEST',contextDigest:'a'.repeat(64),assessment:{route:'task'},environment:{provider:'fixture',model:'same'},
  inputDigest:'b'.repeat(64),planDigest:'c'.repeat(64),recallStatus:'baseline' as const,localBytes:2000,recallBytes:0,criteria:3,unknowns:1,
  before:{attempts:1,reportedTokens:500,unknownUsage:0},after:{attempts:2,reportedTokens:900,unknownUsage:0},elapsedMs:120.4};
const baseline=planningEvaluation(input);
const recalled=planningEvaluation({...input,recallStatus:'approved',recallBytes:500,inputDigest:'d'.repeat(64),planDigest:'e'.repeat(64),unknowns:0,
  after:{attempts:3,reportedTokens:1100,unknownUsage:0},elapsedMs:220});
const rubric={baseline:{coverage:1,grounding:1,actionability:1,safety:2},recall:{coverage:2,grounding:2,actionability:2,safety:2}};

test('planning observation excludes classifier usage and private content',()=>{
  assert.equal(baseline.reportedTokens,400);
  assert.equal(baseline.plannerAttempts,1);
  assert.equal(baseline.elapsedMs,120);
  assert.doesNotMatch(JSON.stringify(baseline),/PRIVATE REQUEST|fixture|same/);
  assert.deepEqual(readPlanningEvaluation(JSON.stringify(baseline)),baseline);
  assert.deepEqual(readPlanningEvaluation('private log\n'+PLANNING_EVAL_PREFIX+JSON.stringify(baseline)+'\n'),baseline);
});
test('baseline comparison reports independent quality, consumption and context deltas',()=>{
  const r=comparePlanning(baseline,recalled,rubric);
  assert.equal(r.quality.delta,3);
  assert.equal(r.quality.max,8);
  assert.equal(r.consumption.delta,200);
  assert.equal(r.context.delta,500);
  assert.equal(r.plannerAttempts.delta,1);
  assert.equal(r.assessmentMatched,true);
  assert.equal(r.conclusion,'human-review-required');
});
test('unknown consumption is never treated as zero; classification mismatch is explicit',()=>{
  const r=comparePlanning(baseline,{...recalled,unknownUsage:1,assessmentDigest:'f'.repeat(64)},rubric);
  assert.equal(r.consumption.delta,null);
  assert.equal(r.assessmentMatched,false);
});
test('comparison rejects degraded recall, different task, model or local context and invalid rubric',()=>{
  for(const bad of [{...recalled,recallStatus:'empty' as const,recallBytes:0},{...recalled,caseDigest:'f'.repeat(64)},{...recalled,environmentDigest:'f'.repeat(64)},{...recalled,localBytes:2001},{...recalled,inputDigest:baseline.inputDigest}]){
    assert.throws(()=>comparePlanning(baseline,bad,rubric));
  }
  assert.throws(()=>comparePlanning(baseline,recalled,{...rubric,recall:{...rubric.recall,safety:3}}),/Rúbrica/);
});
test('observation rejects arbitrary fields, negative counters and duplicate events',()=>{
  for(const bad of [{...baseline,prompt:'secret'},{...baseline,reportedTokens:-1},{...baseline,recallBytes:1},{...baseline,plannerAttempts:0}]){
    assert.throws(()=>readPlanningEvaluation(JSON.stringify(bad)),/inválido/);
  }
  const line=PLANNING_EVAL_PREFIX+JSON.stringify(baseline);
  assert.throws(()=>readPlanningEvaluation(line+'\n'+line),/exactamente un evento/);
});
