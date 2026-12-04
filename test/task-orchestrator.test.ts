import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import type { DocumentSnapshot } from '../src/rag/context.ts';
import type { RecallSnapshot } from '../src/memory/recall.ts';
import { collectContext } from '../src/context-engine.ts';
import { generatePlan, reviewPlan } from '../src/plan.ts';
import { executeApprovedTask, type ExecutionInput } from '../src/task-orchestrator.ts';
import type { Assessment } from '../src/assessment.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function fixture(t: { after: (fn: () => void) => void }) {
  const cwd = mkdtempSync(join(tmpdir(), 'gear-task-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'README.md'), 'original');
  writeFileSync(join(cwd, 'a.test.cjs'), 'fixture');
  const context = collectContext(cwd,['a.test.cjs']);
  const assessment: Assessment = { recommendedRoute: 'task', source: 'llm', confidence: 'medium', reasons: ['Varios pasos'], affectedAreas: [], unknowns: [] };
  const request = 'Implementar un cambio y documentarlo';
  const plan = await generatePlan(request, assessment, async () => JSON.stringify({
    objective: 'Cambio', scope: 'README', steps: ['Editar'], acceptanceCriteria: ['Texto actualizado'], evidenceRequirements: [{files:['README.md'],tests:['a.test.cjs']}], risks: [], assumptions: [], unknowns: [],
  }), undefined, context,['a.test.cjs']);
  const planDecision = await reviewPlan(plan, async () => 's');
  const input: ExecutionInput = { request, assessment, decision: { status: 'selected', route: 'task', source: 'accepted' }, context, plan, planDecision };
  return { cwd, input, refreshContext: () => collectContext(cwd,['a.test.cjs']) };
}
const report = { summary: 'Cambios propuestos', blockedCalls: 0, toolErrors: 0 };

test('solo inicia tras aprobación exacta y gate separado; nunca declara verificado', async t => {
  const { input, refreshContext } = await fixture(t);
  const calls: string[] = [];
  const result = await executeApprovedTask(input, {
    refreshContext, ask: async prompt => { assert.match(prompt, /Iniciar ejecución experimental/); calls.push('gate'); return 's'; },
    execute: async message => { calls.push('execute'); assert.deepEqual(JSON.parse(message).plan, input.plan); return report; },
  });
  assert.deepEqual(calls, ['gate', 'execute']);
  assert.deepEqual(result, { status: 'awaiting-verification', report });
});

test('rechazo, cambio de ruta o plan y falta de aprobación no ejecutan', async t => {
  const { input, refreshContext } = await fixture(t);
  const fail = async () => { assert.fail('no ejecutar'); };
  assert.equal((await executeApprovedTask(input, { refreshContext, ask: async () => 'n', execute: fail })).status, 'cancelled');
  for (const altered of [
    { ...input, request: 'otro objetivo' },
    { ...input, plan: { ...input.plan, scope: 'otro alcance' } },
    { ...input, planDecision: { status: 'cancelled' as const } },
    { ...input, decision: { status: 'selected' as const, route: 'simple' as const, source: 'manual' as const } },
    { ...input, assessment: { ...input.assessment, recommendedRoute: 'sdd' as const } },
  ]) {
    assert.equal((await executeApprovedTask(altered, { refreshContext, ask: fail, execute: fail })).status, 'blocked');
  }
});

test('cambio de contexto antes o durante gate impide ejecución', async t => {
  const { cwd, input, refreshContext } = await fixture(t);
  const fail = async () => { assert.fail('no ejecutar'); };
  writeFileSync(join(cwd, 'README.md'), 'changed');
  assert.equal((await executeApprovedTask(input, { refreshContext, ask: fail, execute: fail })).status, 'blocked');
  writeFileSync(join(cwd, 'README.md'), 'original');
  assert.equal((await executeApprovedTask(input, { refreshContext, ask: async () => {
    writeFileSync(join(cwd, 'README.md'), 'changed again'); return 's';
  }, execute: fail })).status, 'blocked');
});

test('cancelación tardía invalida inicio y fallo de executor no produce resultado exitoso', async t => {
  const { input, refreshContext } = await fixture(t);
  const c = new AbortController();
  await assert.rejects(executeApprovedTask(input, { refreshContext, signal: c.signal,
    ask: async () => { c.abort(); return 's'; }, execute: async () => { assert.fail('no ejecutar'); }
  }), /cancelada/);
  await assert.rejects(executeApprovedTask(input, { refreshContext, ask: async () => 's',
    execute: async () => { throw new Error('provider failure'); }
  }), /provider failure/);
});


test('selección de pruebas y contrato son obligatorios y no admiten mutación',async t=>{
  const {input,refreshContext}=await fixture(t);
  const fail=async()=>assert.fail('no ejecutar ni preguntar');
  const legacy=await generatePlan(input.request,input.assessment,async()=>JSON.stringify({
    objective:'Cambio',scope:'README',steps:['Editar'],acceptanceCriteria:['Texto actualizado'],risks:[],assumptions:[],unknowns:[]
  }),undefined,input.context);
  const approval=await reviewPlan(legacy,async()=> 's');
  assert.equal((await executeApprovedTask({...input,plan:legacy,planDecision:approval},{refreshContext,ask:fail,execute:fail})).status,'blocked');
  assert.equal((await executeApprovedTask(input,{refreshContext,ask:async()=>{
    input.plan.evidenceRequirements![0].files=[];
    return 's';
  },execute:fail})).status,'blocked');
});

test('recall-bound approved plan executes with matching digest but historical memory never reaches executor payload',async t=>{
  const {input,refreshContext}=await fixture(t);
  const entries=[{id:'entry',type:'decision' as const,title:'Technical note',content:'PRIVATE_HISTORICAL_MEMORY'}];
  const encoded=JSON.stringify(entries);
  const recall:RecallSnapshot={entries,bytes:Buffer.byteLength(encoded),digest:createHash('sha256').update(encoded).digest('hex'),scopeDigest:'a'.repeat(64),registrationDigest:'b'.repeat(64)};
  const plan=await generatePlan(input.request,input.assessment,async message=>{
    assert.deepEqual(JSON.parse(message).memoryRecall,entries);
    return JSON.stringify({objective:'Cambio',scope:'README',steps:['Editar'],acceptanceCriteria:['Texto actualizado'],evidenceRequirements:[{files:['README.md'],tests:['a.test.cjs']}],risks:[],assumptions:[],unknowns:[]});
  },undefined,input.context,['a.test.cjs'],recall);
  const planDecision=await reviewPlan(plan,async()=> 's');
  const fail=async()=>assert.fail('must not execute or ask');
  assert.equal((await executeApprovedTask({...input,plan,planDecision},{refreshContext,ask:fail,execute:fail})).status,'blocked');
  const full={...input,plan,planDecision,recall};
  assert.equal((await executeApprovedTask(full,{refreshContext,ask:async()=> 's',execute:async message=>{
    assert.doesNotMatch(message,/PRIVATE_HISTORICAL_MEMORY|memoryRecall/);
    return report;
  }})).status,'awaiting-verification');
  assert.equal((await executeApprovedTask({...full,recall:{...recall,digest:'0'.repeat(64)}},{refreshContext,ask:fail,execute:fail})).status,'blocked');
});

test('documentary plan binds exact approved chunks without forwarding the block to executor',async t=>{
  const {input,refreshContext}=await fixture(t);
  const guid=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
  const entries=[{chunkId:guid(1),documentId:guid(2),versionId:guid(3),sectionId:guid(4),title:'Synthetic note',content:'PRIVATE_DOCUMENT_BLOCK',sourceUri:'synthetic://note',sourceLocator:null}];
  const encoded=JSON.stringify(entries);
  const documents:DocumentSnapshot={entries,bytes:Buffer.byteLength(encoded),digest:createHash('sha256').update(encoded).digest('hex'),registrationDigest:'b'.repeat(64)};
  const plan=await generatePlan(input.request,input.assessment,async message=>{
    assert.deepEqual(JSON.parse(message).documentContext,entries);
    assert.equal(Object.hasOwn(JSON.parse(message),'memoryRecall'),false);
    return JSON.stringify({objective:'Cambio',scope:'README',steps:['Editar'],acceptanceCriteria:['Texto actualizado'],evidenceRequirements:[{files:['README.md'],tests:['a.test.cjs']}],risks:[],assumptions:[],unknowns:[]});
  },undefined,input.context,['a.test.cjs'],undefined,documents);
  const planDecision=await reviewPlan(plan,async()=> 's');
  const fail=async()=>assert.fail('must not execute or ask');
  assert.equal((await executeApprovedTask({...input,plan,planDecision},{refreshContext,ask:fail,execute:fail})).status,'blocked');
  const full={...input,plan,planDecision,documents};
  assert.equal((await executeApprovedTask(full,{refreshContext,ask:async()=> 's',execute:async message=>{
    assert.doesNotMatch(message,/PRIVATE_DOCUMENT_BLOCK|documentContext/);return report;
  }})).status,'awaiting-verification');
  assert.equal((await executeApprovedTask({...full,documents:{...documents,digest:'0'.repeat(64)}},{refreshContext,ask:fail,execute:fail})).status,'blocked');
});
