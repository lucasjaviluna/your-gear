import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessTask, type TaskRoute } from '../src/assessment.ts';
import { parseAutoArgs, runAutoRequest, type AutoHandoff } from '../src/auto-request.ts';
import { createRequest } from '../src/request.ts';
import type { DirectRequest } from '../src/direct-request.ts';

function fixture(route: TaskRoute, answer = 's') {
  const request = createRequest('auto', 'PRIVATE_PROMPT');
  const controller = new AbortController();
  const events: string[] = [];
  const directRequests: DirectRequest[] = [];
  const workflows: AutoHandoff[] = [];
  const input = parseAutoArgs([request.prompt]);
  const ports = {
    signal: controller.signal,
    classify: (prompt: string) => assessTask(prompt, async payload => {
      events.push('classify');
      assert.deepEqual(JSON.parse(payload), { request: request.prompt });
      return JSON.stringify({ recommendedRoute: route, confidence: 'high', reasons: ['fixture'],
        affectedAreas: [], unknowns: route === 'clarify' ? ['missing'] : [] });
    }, controller.signal),
    ask: async (description: string) => {
      events.push('review');
      assert.match(description, /no ejecuta la tarea ni autoriza herramientas/);
      return answer;
    },
    executeDirect: async (direct: DirectRequest) => {
      events.push('direct');
      directRequests.push(direct);
    },
    executeWorkflow: async (handoff: AutoHandoff) => { events.push('workflow'); workflows.push(handoff); },
  };
  return { request, controller, events, directRequests, workflows, input, ports };
}

test('simple confirmada delega exactamente una vez con el mismo UUID y sin extensiones', async () => {
  const f = fixture('simple');
  const result = await runAutoRequest(f.request, f.input, f.ports);
  assert.equal(result.status, 'completed');
  assert.deepEqual(f.events, ['classify', 'review', 'direct']);
  assert.deepEqual(f.directRequests, [{ id: f.request.id, route: 'direct', prompt: f.request.prompt, mode: 'memory' }]);
});

test('task/SDD sin requisitos y reducción manual a simple quedan bloqueadas', async () => {
  for (const route of ['task', 'sdd'] as const) {
    for (const answer of ['s', 'simple']) {
      const f = fixture(route, answer);
      assert.equal((await runAutoRequest(f.request, f.input, f.ports)).status, 'blocked');
      assert.deepEqual(f.events, ['classify', 'review']);
    }
  }
});

test('rechazo y aclaración nunca ejecutan; clarify no puede sustituirse por simple', async () => {
  for (const [route, answer, expected] of [
    ['simple', 'n', 'cancelled'], ['simple', 'clarify', 'needs-clarification'],
    ['clarify', 's', 'needs-clarification'], ['clarify', 'simple', 'cancelled'],
    ['simple', 'task', 'blocked'], ['simple', 'sdd', 'blocked'],
  ] as const) {
    const f = fixture(route, answer);
    assert.equal((await runAutoRequest(f.request, f.input, f.ports)).status, expected);
    assert.deepEqual(f.events, ['classify', 'review']);
  }
});

test('evaluación inválida o fallo de modelo no activa fallback ni revisión', async () => {
  const f = fixture('simple');
  await assert.rejects(runAutoRequest(f.request, f.input, { ...f.ports,
    classify: prompt => assessTask(prompt, async () => 'invalid', f.controller.signal),
  }), /evaluación inválida/);
  await assert.rejects(runAutoRequest(f.request, f.input, { ...f.ports,
    classify: async () => { throw new Error('fixture provider'); },
  }), /fixture provider/);
  assert.deepEqual(f.events, []);
});

test('cancelación antes de clasificar o durante la revisión impide ejecución', async () => {
  const prior = fixture('simple');
  prior.controller.abort();
  await assert.rejects(runAutoRequest(prior.request, prior.input, prior.ports), /cancelada/);
  assert.deepEqual(prior.events, []);
  const during = fixture('simple');
  await assert.rejects(runAutoRequest(during.request, during.input, { ...during.ports, ask: async () => {
    during.controller.abort(); return 's';
  } }), /cancelada/);
  assert.deepEqual(during.events, ['classify']);
});

test('error del ejecutor directo se propaga sin reintentar ni afirmar éxito', async () => {
  const f = fixture('simple');
  let attempts = 0;
  await assert.rejects(runAutoRequest(f.request, f.input, { ...f.ports, executeDirect: async () => {
    attempts++; throw new Error('fixture execution');
  } }), /fixture execution/);
  assert.equal(attempts, 1);
});

test('task completa delega una vez con decisión, prompt y UUID originales', async () => {
  const f = fixture('task');
  const input = parseAutoArgs(['--context','src/a.js','--verify-test','test/a.test.js','--',f.request.prompt]);
  const result = await runAutoRequest(f.request,input,f.ports);
  assert.equal(result.status,'dispatched');
  assert.deepEqual(f.events,['classify','review','workflow']);
  const handoff=f.workflows[0];
  assert.equal(handoff.request,f.request);
  assert.equal(handoff.assessment,result.assessment);
  assert.equal(handoff.decision,result.decision);
  assert.deepEqual(handoff.args,['--run-task','--record','--context','src/a.js','--verify-test','test/a.test.js','--',f.request.prompt]);
});

test('SDD completa conserva scope, pruebas, change y solicitud explícitos', async () => {
  const f=fixture('sdd');
  const input=parseAutoArgs(['--openspec-script','/tools/openspec.js','--change','change-a','--context','src/a.js','--write-file','src/a.js','--verify-test','test/a.test.js','--',f.request.prompt]);
  const result=await runAutoRequest(f.request,input,f.ports);
  assert.equal(result.status,'dispatched');
  assert.deepEqual(f.events,['classify','review','workflow']);
  assert.deepEqual(f.workflows[0].args,['openspec','run','/tools/openspec.js','change-a','--context','src/a.js','--verify-test','test/a.test.js','--write-file','src/a.js','--request',f.request.prompt]);
  assert.equal(f.workflows[0].request.id,f.request.id);
});

test('no descarta scope explícito ni degrada rutas por selección manual', async () => {
  for (const [route,answer] of [['simple','s'],['sdd','task'],['task','simple']] as const) {
    const f=fixture(route,answer);
    const input=parseAutoArgs(['--context','src/a.js','--verify-test','test/a.test.js','--',f.request.prompt]);
    assert.equal((await runAutoRequest(f.request,input,f.ports)).status,'blocked');
    assert.deepEqual(f.events,['classify','review']);
  }
  const f=fixture('task');
  const input=parseAutoArgs(['--change','change-a','--verify-test','test/a.test.js','--',f.request.prompt]);
  assert.equal((await runAutoRequest(f.request,input,f.ports)).status,'blocked');
  assert.equal(f.workflows.length,0);
});

test('parser rechaza opciones ambiguas, duplicadas, extensiones y pruebas inválidas', () => {
  for (const args of [
    ['--context','a.js','prompt'], ['--mcp','server','--','prompt'],
    ['--change','a','--change','b','--','prompt'], ['--verify-test','a.ts','--','prompt'],
    ['--context','a.js','--context','a.js','--','prompt'], ['--verify-test','--','prompt'],
  ]) assert.throws(()=>parseAutoArgs(args));
  assert.equal(parseAutoArgs(['--','--literal']).prompt,'--literal');
});

test('scope SDD inválido y error del workflow no producen fallback', async () => {
  const f=fixture('sdd');
  const input=parseAutoArgs(['--openspec-script','/tools/openspec.js','--change','change-a','--context','src/a.js','--write-file','src/b.js','--verify-test','test/a.test.js','--',f.request.prompt]);
  await assert.rejects(runAutoRequest(f.request,input,f.ports),/SDD requiere/);
  assert.equal(f.workflows.length,0);
  const task=fixture('task');
  let count=0;
  await assert.rejects(runAutoRequest(task.request,parseAutoArgs(['--verify-test','test/a.test.js','--',task.request.prompt]),{
    ...task.ports,executeWorkflow:async()=>{count++;throw new Error('workflow failure');},
  }),/workflow failure/);
  assert.equal(count,1);
  assert.equal(task.directRequests.length,0);
});
