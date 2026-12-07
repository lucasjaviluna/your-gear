import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectContext } from '../src/context-engine.ts';
import { snapshotOpenSpec } from '../src/openspec-inspect.ts';
import { openSpecPlanInputDigest } from '../src/openspec-plan.ts';
import { executeApprovedOpenSpec, parseOpenSpecRunArgs } from '../src/openspec-executor.ts';
import {createSddTrace,scenarioCatalog} from '../src/openspec-trace.ts';
import { versionPlan } from '../src/plan.ts';

test('SDD exige selección explícita válida de archivos, pruebas y solicitud',()=>{
  const args=['/openspec.js','demo','--context','app.js','--write-file','app.js','--verify-test','app.test.js','--request','implement'];
  assert.equal(parseOpenSpecRunArgs(args).request,'implement');
  assert.throws(()=>parseOpenSpecRunArgs(args.map(x=>x==='app.test.js'?'../app.test.js':x)));
  assert.throws(()=>parseOpenSpecRunArgs(args.filter(x=>x!=='--write-file' && x!=='app.js')));
});

test('SDD requiere plan vinculado y gate de inicio; bloquea cambios durante aprobación',async t=>{
  const cwd=mkdtempSync(join(tmpdir(),'gear-sdd-execute-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  mkdirSync(join(cwd,'openspec/changes/demo/specs/example'),{recursive:true});
  writeFileSync(join(cwd,'openspec/config.yaml'),'schema: spec-driven\n');
  writeFileSync(join(cwd,'openspec/changes/demo/specs/example/spec.md'),'spec');
  writeFileSync(join(cwd,'app.js'),'before'); writeFileSync(join(cwd,'app.test.js'),'test');
  const spec='openspec/changes/demo/specs/example/spec.md';
  writeFileSync(join(cwd,spec),'## ADDED Requirements\n### Requirement: Example\nThe app SHALL work.\n#### Scenario: Works\n- **WHEN** run\n- **THEN** succeeds\n');
  const paths=[spec,'app.js','app.test.js']; const context=collectContext(cwd,paths);
  const source={provider:'openspec' as const,version:'2.2.0' as const,change:'demo',treeDigest:snapshotOpenSpec(cwd,'demo').digest,contextDigest:context.digest,paths:context.entries.map(e=>e.path),writePaths:['app.js'],traceVersion:1 as const};
  const request='implement'; const tests=['app.test.js'];
  const plan=versionPlan({objective:'implement',scope:'app',steps:['edit'],acceptanceCriteria:['works'],risks:[],assumptions:[],unknowns:[],evidenceRequirements:[{files:['app.js'],tests}]},1,openSpecPlanInputDigest(request,source,context,tests),tests);
  const bindings=scenarioCatalog(source,context).map(s=>({scenarioId:s.scenarioId,files:['app.js'],tests}));
  const trace=createSddTrace(bindings,source,context,plan,tests);
  const traceDecision={status:'approved' as const,digest:trace.digest};
  const input={cwd,request,source,context,plan,trace,traceDecision,planDecision:{status:'approved' as const,digest:plan.digest,version:1},verificationTests:tests};
  let executions=0;
  const execute=async()=>{executions++;return {summary:'ok',blockedCalls:0,toolErrors:0};};
  const refreshContext=()=>collectContext(cwd,paths);
  assert.equal((await executeApprovedOpenSpec(input,{ask:async()=>'n',execute,refreshContext})).status,'cancelled');
  assert.equal(executions,0);
  assert.equal((await executeApprovedOpenSpec({...input,traceDecision:{status:'approved',digest:'bad'}},{ask:async()=>assert.fail('no gate'),execute,refreshContext})).status,'blocked');
  assert.equal((await executeApprovedOpenSpec({...input,verificationTests:['other.test.js']},{ask:async()=>'s',execute,refreshContext})).status,'blocked');
  assert.equal((await executeApprovedOpenSpec(input,{ask:async()=>{writeFileSync(join(cwd,'app.js'),'changed');return 's';},execute,refreshContext})).status,'blocked');
  assert.equal(executions,0);
  writeFileSync(join(cwd,'app.js'),'before');
  assert.equal((await executeApprovedOpenSpec(input,{ask:async()=>'s',execute,refreshContext})).status,'awaiting-verification');
  assert.equal(executions,1);
});
