import assert from 'node:assert/strict';
import {test} from 'node:test';
import {visibleWidth} from '@earendil-works/pi-tui';
import {TuiSession,parseLaunch} from '../src/tui/session.ts';
import {sections,settingsFields,createSettingsEditor,settingsArgs,fieldValue} from '../src/tui/settings-center.ts';
import {renderShell} from '../src/tui/layout.ts';
import {binary} from '../src/presentation.ts';
import type {DoctorReport} from '../src/developer/doctor.ts';

const done={exitCode:0,cleanupFailed:false,cleanupUncertain:false};
const section=(name:string)=>sections.findIndex(s=>s.label===name);
const field=(name:string,id:string)=>settingsFields(section(name)).find(f=>f.id===id)!;
test('sections expose actual schema fields, typed intents and read-only future options',()=>{
  assert.equal(sections.length,13);
  assert.deepEqual(settingsArgs(field('Resiliencia','runtime.maxRetries'),'2'),['config','runtime','maxRetries','2']);
  assert.throws(()=>settingsArgs(field('Resiliencia','runtime.maxRetries'),'6'),/entero/);
  assert.throws(()=>settingsArgs(field('Resiliencia','runtime.maxRetries'),'1; rm'),/entero/);
  assert.deepEqual(settingsArgs(field('Tokens','runtime.maxReportedTokens'),'--inherit'),['config','runtime','maxReportedTokens','--inherit']);
  assert.deepEqual(settingsArgs(field('Agent Memory','connector.memory'),'off'),['config','connector','memory','off']);
  assert.throws(()=>settingsArgs(field('Agent Memory','registry.memory'),'anything'),/no editable/);
  assert.throws(()=>settingsArgs(field('Autenticación','auth.apiKey'),'SECRET'),/inválida/);
  assert.deepEqual(settingsArgs(field('Autenticación','auth.apiKey'),'set'),['config','credential','set']);
  assert.throws(()=>settingsArgs(field('Modelos','model.default'),'--version'),/modelo/);
  assert.deepEqual(settingsArgs(field('Telemetría','runtime.telemetry'),'false'),['config','runtime','telemetry','false']);
});
test('model selector uses observed catalog and allows only typed model intent',()=>{
  const report={availableModels:['fixture-model','other-model']} as DoctorReport;
  const e=createSettingsEditor(field('Modelos','model.planner'),report)!;
  assert.deepEqual(e.choices,['--inherit','fixture-model','other-model']);
  assert.deepEqual(settingsArgs(e.field,e.choices[1]),['config','model','planner','fixture-model']);
});
test('settings center uses domain approval and refreshes only on success',async()=>{
  const calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p,c)=>{
    calls.push([...args]);
    if(args[0]==='config'){
      const approved=await p.approve('before/after',c.signal,()=>c.abort(),binary('preference'));
      return {...done,exitCode:approved?0:1};
    }
    return done;
  });
  s.selectNext(-1);await s.openSettingsCenter();
  s.moveSettingsSection(section('Agent Memory'));s.startSettingsEdit();
  assert.equal(s.settingsCenter?.editor?.field.id,'connector.memory');
  s.selectNext();assert.equal(s.view,'settings');
  const rejected=s.saveSettingsValue('')!;
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(s.gate?.spec?.kind,'preference');
  s.answer(s.gate!.id,'');await rejected;
  assert.match(s.settingsError,/no aplicado/);
  s.startSettingsEdit();s.moveSettingsChoice(1);
  const accepted=s.saveSettingsValue('')!;
  await new Promise<void>(resolve=>setImmediate(resolve));
  s.answer(s.gate!.id,'s');await accepted;
  assert.deepEqual(calls,[['doctor','--json'],['config','connector','memory','off'],['config','connector','memory','on'],['doctor','--json']]);
});
test('cancel and invalid input do not invoke a mutation; forms remain bounded',async()=>{
  let calls=0;const s=new TuiSession(parseLaunch([]),async()=>{calls++;return done;});
  s.selectNext(-1);await s.openSettingsCenter();
  s.moveSettingsSection(section('Resiliencia'));s.startSettingsEdit();
  await s.saveSettingsValue('0');
  assert.equal(calls,1);assert.match(s.settingsError,/entero/);
  for(const width of [40,80,120]){
    const frame=renderShell(s,width,12,{title:'YOUR GEAR',workspace:'fixture',inputLine:'> ',color:false});
    assert.equal(frame.lines.length,12);assert.ok(frame.lines.every(line=>visibleWidth(line)<=width));
    assert.match(frame.lines.join('\n'),/SETTINGS CENTER/);
  }
  s.cancelDraft();assert.equal(s.settingsCenter?.editor,undefined);
  s.cancelDraft();assert.equal(s.settingsCenter,undefined);assert.equal(calls,1);
});

test('YTK install intent uses fixed command; omit has no effects and blocked result stays optional',async()=>{
  const calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p)=>{
    calls.push([...args]);
    if(args[0]==='component'){
      p.observe?.({kind:'presentation',data:{kind:'component-install',value:{status:'blocked',reason:'Falta release compatible'}}});
      return {...done,exitCode:1};
    }
    return done;
  });
  const f=field('Agent Memory','component.ytk');
  assert.deepEqual(createSettingsEditor(f)?.choices,['omit','install']);
  assert.deepEqual(settingsArgs(f,'install'),['component','install','ytk-memory']);
  assert.throws(()=>settingsArgs(f,'https://example.invalid/package'));
  s.selectNext(-1);await s.openSettingsCenter();s.moveSettingsSection(section('Agent Memory'));
  s.moveSettingsField(1);s.startSettingsEdit();await s.saveSettingsValue('');
  assert.deepEqual(calls,[['doctor','--json']]);
  s.startSettingsEdit();s.moveSettingsChoice(1);await s.saveSettingsValue('');
  assert.deepEqual(calls,[['doctor','--json'],['component','install','ytk-memory'],['doctor','--json']]);
  assert.match(s.settingsError,/Falta release compatible/);
});

test('workspace YTK registration and probe are separate explicit Settings intents',async()=>{
  const calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p)=>{
    calls.push([...args]);
    if(args[0]==='component'){
      p.observe?.({kind:'presentation',data:{kind:'component-registration',value:{status:'blocked',reason:'Falta release compatible'}}});
      return {...done,exitCode:1};
    }
    return done;
  });
  const f=field('Agent Memory','component.registration');
  assert.deepEqual(createSettingsEditor(f)?.choices,['omit','configure','probe']);
  assert.deepEqual(settingsArgs(f,'configure'),['component','register','ytk-memory']);
  assert.deepEqual(settingsArgs(f,'probe'),['component','probe','ytk-memory']);
  s.selectNext(-1);await s.openSettingsCenter();s.moveSettingsSection(section('Agent Memory'));
  const fields=settingsFields(section('Agent Memory'));
  s.moveSettingsField(fields.findIndex(item=>item.id===f.id));s.startSettingsEdit();await s.saveSettingsValue('');
  assert.deepEqual(calls,[['doctor','--json']]);
  s.startSettingsEdit();s.moveSettingsChoice(1);await s.saveSettingsValue('');
  assert.deepEqual(calls,[['doctor','--json'],['component','register','ytk-memory'],['doctor','--json']]);
  assert.match(s.settingsError,/Falta release compatible/);
});

test('memory offers and curated capture use explicit Settings intents',()=>{
  assert.deepEqual(settingsArgs(field('Agent Memory','connector.memoryBootstrap'),'on'),['config','connector','memoryBootstrap','on']);
  assert.deepEqual(settingsArgs(field('Agent Memory','connector.memoryCheckpoints'),'--inherit'),['config','connector','memoryCheckpoints','--inherit']);
  assert.deepEqual(createSettingsEditor(field('Agent Memory','component.capture'))?.choices,['omit','capture']);
  assert.deepEqual(settingsArgs(field('Agent Memory','component.capture'),'capture'),['memory','capture','--guided']);
});

test('maintenance actions are explicit and omit is the default',()=>{
  const f=field('Agent Memory','component.maintenance');
  const editor=createSettingsEditor(f)!;
  assert.equal(editor.index,0);
  assert.deepEqual(editor.choices,['omit','check-updates','backup','list-backups','restore','update','rollback','migrate-copy','migrate-activate','activate-copy','rollback-data','detach','reattach','uninstall']);
  for(const action of editor.choices.slice(1))assert.deepEqual(settingsArgs(f,action),['component',action,'ytk-memory']);
  assert.throws(()=>settingsArgs(f,'omit'));
});

test('resilience and token settings expose all limits, inheritance, units and atomic backoff intent',()=>{
  for(const key of ['timeoutMs','operationTimeoutMs','maxModelAttempts','maxRetries','retryBaseMs','retryCapMs']){
    const f=field('Resiliencia','runtime.'+key);
    assert.ok(createSettingsEditor(f));
    assert.deepEqual(settingsArgs(f,'--inherit'),['config','runtime',key,'--inherit']);
  }
  const pair=field('Resiliencia','runtime.retryWindow');
  assert.equal(createSettingsEditor(pair)?.initial,'inherit,inherit');
  assert.deepEqual(settingsArgs(pair,'10000,20000'),['config','retry-window','10000','20000']);
  assert.deepEqual(settingsArgs(pair,'inherit, 20000'),['config','retry-window','--inherit','20000']);
  assert.deepEqual(settingsArgs(pair,'--inherit'),['config','retry-window','--inherit','--inherit']);
  for(const value of ['0,2','100,60001','1','1,2,3','1; rm,2'])assert.throws(()=>settingsArgs(pair,value));
  // This rendering test only supplies the runtime slice of the diagnostic report.
  const runtimeFixture={runtime:[{key:'timeoutMs',value:5000,stored:10000,source:'environment',status:'valid',scope:'user',sensitivity:'non-secret',apply:'next-run'}]} satisfies Pick<DoctorReport,'runtime'>;
  const report=runtimeFixture as unknown as DoctorReport;
  assert.equal(fieldValue(field('Resiliencia','runtime.timeoutMs'),report).value,'5000 ms');
  assert.equal(fieldValue(field('Resiliencia','runtime.timeoutMs'),report).stored,'10000 ms');
});

test('guided TUI defaults expose only safe route and metrics window choices',()=>{
  const route=field('Workflows','runtime.tuiDefaultRoute'),window=field('Telemetría','runtime.tuiMetricsWindow');
  assert.deepEqual(createSettingsEditor(route)?.choices,['--inherit','direct','auto','plan']);
  assert.deepEqual(createSettingsEditor(window)?.choices,['--inherit','7','30','90','all']);
  assert.deepEqual(settingsArgs(route,'auto'),['config','runtime','tuiDefaultRoute','auto']);
  assert.deepEqual(settingsArgs(window,'all'),['config','runtime','tuiMetricsWindow','all']);
  assert.throws(()=>settingsArgs(route,'task'));
  assert.throws(()=>settingsArgs(window,'500'));
  for(const id of ['runtime.telemetry','runtime.telemetryStorage','runtime.telemetryMaxRuns','runtime.telemetryRetentionDays'])assert.ok(createSettingsEditor(field('Telemetría',id)));
  for(const id of ['runtime.tuiTitle','runtime.tuiColor'])assert.ok(createSettingsEditor(field('Apariencia',id)));
});
