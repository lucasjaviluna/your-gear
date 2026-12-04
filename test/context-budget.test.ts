import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync,mkdtempSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_CONTEXT_POLICY,parseContextPolicyArgs,localBudget,recallBudget } from '../src/context-budget.ts';
import { collectContext,collectContextSelection } from '../src/context-engine.ts';

test('explicit budget/only options preserve default behavior and reject invalid or duplicate flags',()=>{
  assert.deepEqual(parseContextPolicyArgs(['--recall','x']),{policy:DEFAULT_CONTEXT_POLICY,rest:['--recall','x'],explicit:false});
  assert.deepEqual(parseContextPolicyArgs(['--context-only','--context-budget','4000','--bootstrap']),{policy:{totalBytes:4000,includeDefaults:false},rest:['--bootstrap'],explicit:true});
  for(const value of ['0','1','30001','1.5','01','-1',''])
    assert.throws(()=>parseContextPolicyArgs(['--context-budget',value]),/context|Presupuesto/);
  assert.throws(()=>parseContextPolicyArgs(['--context-only','--context-only']),/duplicado/);
  assert.throws(()=>parseContextPolicyArgs(['--context-budget','300','--context-budget','400']),/context-budget/);
});
test('shared budget gives explicit local evidence priority and bounds remaining recall',()=>{
  assert.equal(localBudget(DEFAULT_CONTEXT_POLICY),24000);
  assert.equal(recallBudget(DEFAULT_CONTEXT_POLICY,24000),6000);
  assert.equal(recallBudget({totalBytes:2000,includeDefaults:false},1900),100);
  assert.equal(recallBudget({totalBytes:2,includeDefaults:false},2),0);
  assert.throws(()=>recallBudget({totalBytes:2000,includeDefaults:true},2001),/fuera de presupuesto/);
});
test('selection traces sources; no silent omission of explicit files, root defaults optional',t=>{
  const cwd=mkdtempSync(join(tmpdir(),'gear-context-budget-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  mkdirSync(join(cwd,'src'));
  writeFileSync(join(cwd,'src','a.ts'),'x'.repeat(200));
  writeFileSync(join(cwd,'README.md'),'y'.repeat(200));
  const base=collectContextSelection(cwd,['src/a.ts']);
  assert.deepEqual(base.sources,[{path:'src/a.ts',source:'explicit'},{path:'README.md',source:'root-default'}]);
  const only={totalBytes:300,includeDefaults:false};
  const selected=collectContextSelection(cwd,['src/a.ts'],undefined,only);
  assert.deepEqual(selected.sources,[{path:'src/a.ts',source:'explicit'}]);
  assert.equal(selected.omittedDefaults,0);
  assert.deepEqual(collectContext(cwd,['src/a.ts'],undefined,only),selected.snapshot);
  const limited=collectContextSelection(cwd,['src/a.ts'],undefined,{totalBytes:300,includeDefaults:true});
  assert.equal(limited.snapshot.entries.length,1);
  assert.ok(limited.omittedDefaults>0);
  assert.throws(()=>collectContext(cwd,['src/a.ts','README.md'],undefined,only),/archivo de contexto explícito/);
  assert.equal(collectContext(cwd,[],undefined,{totalBytes:2,includeDefaults:false}).bytes,2);
});
