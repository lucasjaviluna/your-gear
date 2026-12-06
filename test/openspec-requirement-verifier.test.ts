import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessRequirementEvidence, parseOpenSpecRequirements, requirementTraceItems } from '../src/openspec-requirement-verifier.ts';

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

const spec=(content:string)=>({path:'openspec/changes/demo/specs/billing/spec.md',content});
test('REMOVED header and bullet forms plus RENAMED pairs produce distinct operation rows',()=>{
  const requirements=parseOpenSpecRequirements('demo',[spec([
    '## REMOVED Requirements','### Requirement: Legacy billing','**Reason**: retired',
    '- `### Requirement: Late fees`','* ### Requirement: Old receipt','+ `### Requirement: Old report`',
    '## RENAMED Requirements','* FROM: `### Requirement: Invoice generation`','+ TO: `### Requirement: Invoice creation`',
    'FROM: ### Requirement: Discount','TO: ### Requirement: Rebate',
  ].join('\n'))]);
  assert.deepEqual(requirements.map(r=>[r.delta,r.name,r.renamedTo]),[
    ['removed','Legacy billing',undefined],['removed','Late fees',undefined],['removed','Old receipt',undefined],['removed','Old report',undefined],
    ['renamed','Invoice generation','Invoice creation'],['renamed','Discount','Rebate'],
  ]);
  assert.ok(requirements.every(r=>r.scenarios.length===0));
  const items=requirements.flatMap(requirementTraceItems);
  assert.equal(items.length,6);assert.ok(items.every(i=>i.kind==='operation'));
  assert.equal(new Set(items.map(i=>i.id)).size,6);
  const bindings=items.map(i=>({scenarioId:i.id,files:['billing.js'],tests:['billing.test.js']}));
  const input={requirements,bindings,contextPaths:['billing.js'],selectedTests:['billing.test.js'],testResults:[]};
  assert.ok(assessRequirementEvidence(input).every(row=>row.status==='test-not-run'));
  assert.equal(assessRequirementEvidence({...input,bindings:bindings.slice(1)})[0].status,'unmapped');
  assert.ok(assessRequirementEvidence({...input,testResults:[{path:'billing.test.js',status:'exit-zero',exitCode:0,outputTruncated:false}]}).every(row=>row.status==='ready-for-human-review'));
});
test('mixed deltas preserve authored scenarios and ignore fenced examples',()=>{
  const requirements=parseOpenSpecRequirements('demo',[spec([
    '## ADDED Requirements ##','### Requirement: Billing C# ###','Billing SHALL work.',
    '#### Scenario: Works ####','- **WHEN** called','- **THEN** succeeds',
    '```markdown','## REMOVED Requirements','- `### Requirement: Not real`','```',
    '## MODIFIED Requirements','### Requirement: Existing','#### Scenario: Still works','- **THEN** succeeds',
    '## REMOVED Requirements','### Requirement: Legacy','#### Scenario: Legacy gone','- **THEN** unavailable',
  ].join('\n'))]);
  assert.deepEqual(requirements.map(r=>[r.delta,r.name]),[['added','Billing C#'],['modified','Existing'],['removed','Legacy']]);
  assert.equal(requirements[0].scenarios[0].name,'Works');
  assert.deepEqual(requirementTraceItems(requirements[2]).map(i=>i.kind),['operation','scenario']);
});
test('ambiguous, incomplete or empty deltas fail closed',()=>{
  const invalid=[
    '## RENAMED Requirements\n- FROM: ### Requirement: A',
    '## RENAMED Requirements\n- TO: ### Requirement: B',
    '## RENAMED Requirements\n- FROM: ### Requirement: A\n- FROM: ### Requirement: B\n- TO: ### Requirement: C',
    '## RENAMED Requirements\n- FROM: ### Requirement: A\n## RENAMED Requirements\n- TO: ### Requirement: B',
    '## RENAMED Requirements\n- FROM: ### Requirement: A\n- TO: ### Requirement: B\n- FROM: ### Requirement: C\n- TO: ### Requirement: B',
    '## REMOVED Requirements\n- `### Requirement: A`\n### Requirement: A',
    '## ADDED Requirements\n### Requirement: A\nno scenario',
    '## MODIFIED Requirements\n### Requirement: A\nno scenario',
    '## Notes\n### Requirement: A',
    '## REMOVED Requirements\n```markdown\n- ### Requirement: A',
  ];
  for(const content of invalid)assert.throws(()=>parseOpenSpecRequirements('demo',[spec(content)]),undefined,content);
  assert.throws(()=>parseOpenSpecRequirements('demo',[spec('## REMOVED Requirements\n- ### Requirement: A'),{path:'openspec/changes/demo/specs/empty/spec.md',content:'## ADDED Requirements'}]));
});
