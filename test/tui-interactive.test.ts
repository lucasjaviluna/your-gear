import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate as tick} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {visibleWidth} from '@earendil-works/pi-tui';
import {TuiSession,parseLaunch,preferredLaunch,preferredWindowIndex,promptArgs,recoveryArgs,preferenceArgs,choices} from '../src/tui/session.ts';
import {planLines,historyLines,metricLines,gateTitle,gateChoiceLine} from '../src/tui/views.ts';
import {renderShell} from '../src/tui/layout.ts';
import {binary,type Presentation,type GateSpec} from '../src/presentation.ts';
import type {ApplicationPorts,ApplicationResult} from '../src/application-ports.ts';
import {createTelemetry} from '../src/telemetry/events.ts';
import {inspectTelemetry} from '../src/telemetry/trace.ts';
import {runApplication} from '../src/application.ts';
import {createWorkflowJournal} from '../src/workflow-journal.ts';
import {reviewRoute} from '../src/route-review.ts';
import {reviewPlan,versionPlan} from '../src/plan.ts';
const done:ApplicationResult={exitCode:0,cleanupFailed:false,cleanupUncertain:false};
const emit=(ports:ApplicationPorts,data:Presentation)=>ports.observe?.({kind:'presentation',data});
const assessment={source:'llm' as const,recommendedRoute:'task' as const,confidence:'high' as const,reasons:['reason'],affectedAreas:['src'],unknowns:[]};
const plan=versionPlan({objective:'Implementar',scope:'src',steps:['Inspeccionar','Editar'],acceptanceCriteria:['Resultado esperado'],risks:['Riesgo'],assumptions:[],unknowns:[]},1);
async function gate(s:TuiSession){
  for(let i=0;i<20&&!s.gate;i++)await tick();
  assert.ok(s.gate);return s.gate;
}
test('semantic views show plan, criteria, test evidence and outcome without parsing stdout',async()=>{
  const s=new TuiSession(parseLaunch([]),async(_args,p)=>{
    emit(p,{kind:'assessment',value:assessment});
    emit(p,{kind:'route',value:{status:'selected',route:'task',source:'accepted'}});
    emit(p,{kind:'plan',value:plan});
    emit(p,{kind:'plan-decision',value:{status:'approved',digest:plan.digest,version:plan.version}});
    emit(p,{kind:'test',value:{path:'test/a.test.cjs',status:'exit-zero',exitCode:0,outputTruncated:false}});
    emit(p,{kind:'verification',value:{status:'inconclusive',criteria:[{index:0,status:'insufficient',evidenceIds:['t1'],reason:'Falta evidencia'}],evidence:[{id:'t1',kind:'test',path:'test/a.test.cjs',status:'exit-zero',exitCode:0}]}});
    p.observe?.({kind:'text',channel:'output',text:'{"status":"accepted"}'});
    return {...done,exitCode:1,requestStatus:'inconclusive'};
  });
  await s.submit('work');
  const lines=planLines(s).join('\n');
  assert.match(lines,/Plan v1 · approved/);assert.match(lines,/Resultado esperado/);
  assert.match(lines,/VERIFICACIÓN: inconclusive/);assert.match(lines,/Falta evidencia/);
  assert.doesNotMatch(lines,/"status":"accepted"/);
  assert.equal(s.result?.requestStatus,'inconclusive');
});
test('timeline records only unique observations, includes attempts, tools, connectors, failure and linkage',async()=>{
  const workflowId=randomUUID(),parentWorkflowId=randomUUID(),requestId=randomUUID();
  const s=new TuiSession(parseLaunch([]),async(_a,p)=>{
    const t=createTelemetry('recovery',e=>p.observe?.({kind:'observation',event:e}));
    t.linkRequest({id:requestId,route:'task'});t.linkWorkflow(workflowId,parentWorkflowId);t.phase('preparing');t.phase('classifying');
    t.operation({operation:'classifier',attempt:1,status:'started'});
    t.operation({operation:'classifier',attempt:1,status:'failed',durationMs:1,failureCode:'provider-error'});
    t.workflow({kind:'tool-observation',tool:'read',outcome:'blocked'});
    t.workflow({kind:'connector-phase',connector:'memory',phase:'failed'});
    t.finish({...done,exitCode:1,requestStatus:'failed',failureCode:'provider-error',abortedDuringWork:false});
    return {...done,exitCode:1,requestStatus:'failed'};
  });
  await s.submit('work');
  assert.deepEqual(s.observation.phases,['preparing','classifying']);
  assert.equal(s.observation.workflowId,workflowId);assert.equal(s.observation.parentWorkflowId,parentWorkflowId);
  assert.equal(s.observation.failureCode,'provider-error');
  assert.match(s.observation.timeline.join('\n'),/Tool read \/ blocked/);
  assert.match(s.observation.timeline.join('\n'),/memory \/ failed/);
});
test('effectful review defaults to rejection and requires bottom preview and two distinct confirmations',async()=>{
  const s=new TuiSession(parseLaunch([]),async(_a,p,c)=>{
    const result=await p.ask('Exact preview',c.signal,()=>c.abort(),binary('execution'));
    assert.equal(result,'s');return done;
  });
  const running=s.submit('work')!;const g=await gate(s);
  assert.equal(choices(g)?.[0].value,'');assert.match(gateTitle(s),/Autorizar ejecución/);
  s.changeChoice(1);
  assert.equal(s.confirmChoice(g.id,false,false),false);
  assert.equal(s.gateArmed,false);
  assert.equal(s.confirmChoice(g.id,true,false),false);assert.equal(s.gateArmed,true);
  assert.match(gateChoiceLine(s)!,/Confirmar/);
  assert.equal(s.confirmChoice(g.id,true,false),false);
  s.changeChoice(-1);s.changeChoice(1);assert.equal(s.gateArmed,false);
  assert.equal(s.confirmChoice(g.id,true,false),false);
  assert.equal(s.confirmChoice(g.id+1,true,true),false);
  assert.equal(s.confirmChoice(g.id,true,true),true);
  assert.equal(s.confirmChoice(g.id,true,true),false);await running;
});
test('route choices preserve domain behavior; plan metadata never changes exact review text or digest',async()=>{
  let spec:GateSpec|undefined;
  const decision=await reviewRoute(assessment,async(_description,meta)=>{spec=meta;return 'simple';});
  assert.deepEqual(spec,{kind:'route',choices:'route'});assert.deepEqual(decision,{status:'selected',route:'simple',source:'manual'});
  const result=await reviewPlan(plan,async(description,meta)=>{
    assert.deepEqual(meta,binary('plan'));assert.match(description,new RegExp(plan.digest));return 'n';
  });
  assert.equal(result.status,'cancelled');
  const clarification=await reviewRoute({...assessment,recommendedRoute:'clarify'},async(_description,meta)=>{
    assert.equal(meta?.choices,'clarify');return 's';
  });assert.equal(clarification.status,'needs-clarification');
});
test('guided recovery uses explicit new paths/tests, requires reconciliation and delegates new run',async()=>{
  const id=randomUUID(),calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p,c)=>{
    calls.push([...args]);
    if(args[0]==='workflows')emit(p,{kind:'history',value:[{id,stage:'failed',complete:true,effectsMayHaveOccurred:true,hasCheckpoint:false}]});
    if(args[0]==='workflow'&&args[1]==='reconcile')emit(p,{kind:'reconciliation',value:{workflowId:id,stage:'failed',complete:true,effectsMayHaveOccurred:true,executionReturned:true,baselineAvailable:true,
      files:[{path:'src/a file.ts',status:'changed'}],unreviewedBaselineFiles:0,conclusion:'manual-review-required'}});
    if(args[0]==='--recover')assert.equal(await p.ask('Reconcile again and confirm new run',c.signal,()=>c.abort(),binary('recovery')),'');
    return done;
  });
  s.selectNext();s.selectNext();await s.refresh();
  s.startRecovery();assert.ok(s.draft);assert.equal(s.recoverSelected(),undefined);
  s.advanceRecovery('src/a file.ts');s.advanceRecovery('');s.advanceRecovery('bad.test.ts');assert.equal(s.draft?.tests.length,0);
  s.advanceRecovery('test/a.test.cjs');s.advanceRecovery('');
  await s.advanceRecovery('Solo lo pendiente');
  assert.match(historyLines(s).join('\n'),/changed/);
  assert.deepEqual(calls[1],['workflow','reconcile',id,'--context','src/a file.ts']);
  const run=s.recoverSelected()!;const g=await gate(s);assert.equal(g.spec?.kind,'recovery');
  assert.deepEqual(calls[2],['--recover',id,'--context','src/a file.ts','--verify-test','test/a.test.cjs','--','Solo lo pendiente']);
  s.confirmChoice(g.id,true,false);await run;
});
test('recovery selection rejects invalid paths, accepted history and missing reconciliation',async()=>{
  const id=randomUUID();
  assert.throws(()=>recoveryArgs({id,step:'ready',context:['--record'],tests:['a.test.cjs'],remaining:'work'}),/inválida/);
  const s=new TuiSession(parseLaunch([]),async(_a,p)=>{
    emit(p,{kind:'history',value:[{id,stage:'accepted',complete:true,effectsMayHaveOccurred:true,hasCheckpoint:false}]});return done;
  });
  s.selectNext();s.selectNext();await s.refresh();s.startRecovery();assert.equal(s.draft,undefined);
});
test('metrics use validated report, indicate unknown consumption and query windows; exports are explicit',async()=>{
  const events:unknown[]=[];const t=createTelemetry('direct',e=>events.push(e));
  t.operation({operation:'direct',attempt:1,status:'started'});
  t.operation({operation:'direct',attempt:1,status:'completed',durationMs:1,usage:{reportedTokens:0,unknownUsage:1,messages:0}});
  t.finish({...done,abortedDuringWork:false});
  const report=inspectTelemetry(events.map(e=>JSON.stringify(e)).join('\n')),calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p,c)=>{
    calls.push([...args]);
    if(args[1]==='report')emit(p,{kind:'metrics',value:{schema:1,windowDays:Number(args[3]),files:[],unreadable:0,pending:0,report}});
    if(args.includes('--endpoint'))assert.equal(await p.approve('exact payload',c.signal,()=>c.abort(),binary('export')),false);
    return done;
  });
  s.selectNext();s.selectNext();s.selectNext();assert.equal(calls.length,0);
  await s.refresh();assert.match(metricLines(s).join('\n'),/total desconocido/);
  await s.cycleWindow();assert.deepEqual(calls[1],['telemetry','report','--days','30']);
  await s.exportMetrics('json');assert.deepEqual(calls[2],['telemetry','export','json','--days','30']);
  s.editEndpoint();const sending=s.sendMetrics('http://127.0.0.1:4318/v1/metrics')!;const g=await gate(s);
  assert.equal(g.spec?.kind,'export');assert.equal(choices(g)?.[0].value,'');
  s.confirmChoice(g.id,true,false);await sending;
});
test('settings only allow explicit preference intents and domain approval, no arbitrary command',async()=>{
  assert.throws(()=>preferenceArgs('["telemetry","prune","--days","1"]'),/Solo/);
  assert.throws(()=>preferenceArgs('{"model":"x"}'),/inválida/);
  assert.deepEqual(preferenceArgs('["model","planner","--inherit"]'),['config','model','planner','--inherit']);
  const calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p,c)=>{
    calls.push([...args]);
    if(args[0]==='config')assert.equal(await p.approve('before/after',c.signal,()=>c.abort(),binary('preference')),false);
    return done;
  });
  s.selectNext(-1);assert.equal(s.view,'settings');
  await s.refresh();await s.catalog();s.editPreferences();
  const run=s.savePreferences('["connector","mcp","off"]')!;
  const g=await gate(s);assert.equal(g.spec?.kind,'preference');s.confirmChoice(g.id,true,false);await run;
  assert.deepEqual(calls,[['doctor','--json'],['doctor','--json','--models'],['config','connector','mcp','off']]);
});
test('actual application workflow list publishes detached typed data and preserves stdout',async t=>{
  const root=mkdtempSync(join(tmpdir(),'gear-tui-c-')),cwd=join(root,'workspace'),home=join(root,'home'),agentDir=join(home,'.your-gear');
  mkdirSync(cwd);mkdirSync(home);mkdirSync(agentDir);
  const previousCwd=process.cwd(),keys=['HOME','USERPROFILE','YOUR_GEAR_TELEMETRY','YOUR_GEAR_TELEMETRY_STORAGE','YOUR_GEAR_TIMEOUT_MS'] as const;
  const previous=keys.map(k=>process.env[k]);
  t.after(()=>{process.chdir(previousCwd);keys.forEach((k,i)=>{if(previous[i]===undefined)delete process.env[k];else process.env[k]=previous[i];});rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
  process.chdir(cwd);process.env.HOME=home;process.env.USERPROFILE=home;delete process.env.YOUR_GEAR_TELEMETRY;delete process.env.YOUR_GEAR_TELEMETRY_STORAGE;delete process.env.YOUR_GEAR_TIMEOUT_MS;
  const journal=createWorkflowJournal(cwd,agentDir);journal.finish('failed');journal.close();
  let output='',seen=false;
  const result=await runApplication(['workflows'],{inputTTY:false,outputTTY:false,diagnosticTTY:false,
    output:text=>{output+=text;},diagnostic:()=>{},approve:async()=>false,ask:async()=>'',askSetup:async()=>'',observe:event=>{
      if(event.kind==='presentation'&&event.data.kind==='history'){seen=true;assert.equal(event.data.value[0].id,journal.id);event.data.value.length=0;}
    }});
  assert.equal(result.exitCode,0);assert.equal(seen,true);assert.equal(JSON.parse(output)[0].id,journal.id);
});
test('all views remain bounded at narrow sizes and gate category is rendered without external ANSI',async()=>{
  const s=new TuiSession(parseLaunch([]),async(_a,p,c)=>{await p.ask('review \x1b[31m text',c.signal,()=>c.abort(),binary('test'));return done;});
  for(const width of [40,80,120])for(let i=0;i<5;i++){
    const frame=renderShell(s,width,18,{title:'YOUR GEAR',workspace:'fixture',inputLine:'> ',color:false});
    assert.ok(frame.lines.length<=18);assert.ok(frame.lines.every(line=>visibleWidth(line)<=width));s.selectNext();
  }
  const run=s.submit('work')!;const g=await gate(s);
  const frame=renderShell(s,80,18,{title:'YOUR GEAR',workspace:'fixture',inputLine:'> ',color:false});
  assert.match(frame.lines.join('\n'),/Ejecutar prueba/);assert.doesNotMatch(frame.lines.join('\n'),/\x1b/);
  s.confirmChoice(g.id,true,false);await run;
});

test('SDD Plan view renders scenario and operation evidence without granting acceptance or parsing text',async()=>{
  let first=true;
  const s=new TuiSession(parseLaunch([]),async(_args,p)=>{
    if(first){
      first=false;
      emit(p,{kind:'verification',value:{status:'inconclusive',criteria:[],evidence:[],requirementEvidence:{digest:'trace-digest',rows:[
        {requirementId:'r1',scenarioId:'s1',requirement:'Retry',scenario:'Transient failure',kind:'scenario',delta:'added',path:'openspec/changes/demo/specs/retry/spec.md',status:'ready-for-human-review',files:['retry.cjs'],tests:['retry.test.cjs'],reason:'Evidence available'},
        {requirementId:'r2',scenarioId:'s2',requirement:'Old name',scenario:'Renombre: Old name → New name',kind:'operation',delta:'renamed',renamedTo:'New name',path:'openspec/changes/demo/specs/retry/spec.md',status:'test-failed',files:['retry.cjs'],tests:['retry.test.cjs'],reason:'Missing evidence\x1b[31m'},
      ]}}});
      p.observe?.({kind:'text',channel:'output',text:'{"status":"accepted"}'});
      return {...done,exitCode:1,requestStatus:'inconclusive'};
    }
    return done;
  });
  await s.submit('work');
  const lines=planLines(s).join('\n');
  assert.match(lines,/TRAZABILIDAD SDD · 1\/2 fuentes listas para revisión/);
  assert.match(lines,/Escenario: Transient failure/);
  assert.match(lines,/RENAMED · Old name · test-failed/);
  assert.match(lines,/Operación: Renombre/);
  assert.match(lines,/Destino: New name/);
  assert.match(lines,/Test: retry.test.cjs/);
  assert.match(lines,/no certifica cobertura semántica ni aceptación/);
  assert.doesNotMatch(lines,/\x1b/);
  assert.doesNotMatch(lines,/"status":"accepted"/);
  assert.equal(s.result?.requestStatus,'inconclusive');
  await s.submit('another task');
  assert.doesNotMatch(planLines(s).join('\n'),/TRAZABILIDAD SDD/);
});

test('bare TUI can use safe route defaults; explicit flags and preview are authoritative',()=>{
  assert.deepEqual(promptArgs(preferredLaunch(parseLaunch([]),[],'plan'),'fixture'),['--plan','--','fixture']);
  assert.deepEqual(promptArgs(preferredLaunch(parseLaunch([]),[],'auto'),'fixture'),['--auto','--','fixture']);
  assert.deepEqual(promptArgs(preferredLaunch(parseLaunch([]),[],'task'),'fixture'),['--','fixture']);
  const explicit=['--plan','--context','README.md'];
  assert.deepEqual(preferredLaunch(parseLaunch(explicit),explicit,'auto'),parseLaunch(explicit));
  const preview=['--preview'];
  assert.equal(preferredLaunch(parseLaunch(preview),preview,'auto').preview,true);
  assert.equal(preferredWindowIndex('all'),3);
  assert.equal(preferredWindowIndex('invalid'),0);
});
test('metrics select exact trace, detail blocks sample exports and F5 restores window',async()=>{
  const events:unknown[]=[];const t=createTelemetry('direct',e=>events.push(e));
  t.finish({...done,abortedDuringWork:false});
  const report=inspectTelemetry(events.map(e=>JSON.stringify(e)).join('\n')),calls:string[][]=[];
  assert.equal(report.traces.length,1);
  const id=report.traces[0].runId;
  const s=new TuiSession(parseLaunch([]),async(args,p)=>{
    calls.push([...args]);
    emit(p,{kind:'metrics',value:{schema:1,windowDays:null,files:[],unreadable:0,pending:0,report}});
    return done;
  },()=>{},'all');
  s.selectNext();s.selectNext();s.selectNext();
  await s.refresh();assert.deepEqual(calls[0],['telemetry','report']);
  s.moveMetricsTrace(1);assert.equal(s.metricsTraceIndex,0);
  await s.inspectMetricsTrace();assert.deepEqual(calls[1],['telemetry','show',id]);
  assert.equal(s.metricsDetail,true);
  assert.match(metricLines(s).join('\n'),/Detalle de una ejecución/);
  await s.exportMetrics('json');s.editEndpoint();await s.cycleWindow();
  assert.equal(calls.length,2);assert.equal(s.exportEditing,false);
  await s.refresh();assert.equal(s.metricsDetail,false);
  assert.deepEqual(calls[2],['telemetry','report']);
});

test('route and plan use one explicit confirmation after reviewing the whole preview',async()=>{
  for(const kind of ['route','plan'] as const){
    const s=new TuiSession(parseLaunch([]),async(_args,p,c)=>{
      assert.equal(await p.ask('Exact preview',c.signal,()=>c.abort(),{kind,choices:kind==='route'?'route':'binary'}),'s');
      return done;
    });
    const running=s.submit('work')!,g=await gate(s);
    assert.equal(choices(g)?.[0].value,'');
    s.changeChoice(1);
    assert.equal(s.confirmChoice(g.id+1,true,false),false);
    assert.equal(s.confirmChoice(g.id,false,false),false);
    assert.equal(s.confirmChoice(g.id,true,false),true);
    assert.equal(s.confirmChoice(g.id,true,false),false);
    await running;
  }
});
