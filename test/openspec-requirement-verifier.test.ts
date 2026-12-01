import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessRequirementEvidence, parseOpenSpecRequirements } from '../src/openspec-requirement-verifier.ts';

test('traza escenarios a evidencia explícita sin inferir aceptación',()=>{
  const files=[{path:'openspec/changes/demo/specs/retry/spec.md',content:'## ADDED Requirements\n### Requirement: Retry\nThe helper SHALL retry.\n#### Scenario: Failure\n- **WHEN** the first call fails\n- **THEN** retry once\n'}];
  const requirements=parseOpenSpecRequirements('demo',files);
  const scenarioId=requirements[0].scenarios[0].id;
  const base={requirements,contextPaths:['retry.js'],selectedTests:['retry.test.js'],testResults:[]};
  assert.equal(assessRequirementEvidence({...base,bindings:[]})[0].status,'unmapped');
  const bindings=[{scenarioId,files:['retry.js'],tests:['retry.test.js']}];
  assert.equal(assessRequirementEvidence({...base,bindings})[0].status,'test-not-run');
  assert.equal(assessRequirementEvidence({...base,bindings,testResults:[{path:'retry.test.js',status:'exit-zero',exitCode:0,outputTruncated:false}]})[0].status,'ready-for-human-review');
  assert.throws(()=>assessRequirementEvidence({...base,bindings:[...bindings,...bindings]}));
  assert.throws(()=>parseOpenSpecRequirements('demo',[{...files[0],path:'../spec.md'}]));
});
