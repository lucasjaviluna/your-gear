import assert from 'node:assert/strict';
import {test} from 'node:test';
import {visibleWidth} from '@earendil-works/pi-tui';
import {TuiSession,parseLaunch} from '../src/tui/session.ts';
import {paletteMatches} from '../src/tui/palette.ts';
import {renderShell} from '../src/tui/layout.ts';
import {metricLines} from '../src/tui/views.ts';
import {createTelemetry} from '../src/telemetry/events.ts';
import {MAX_SESSION_RUNS,SessionMetricsSample} from '../src/tui/session-metrics.ts';
const done={exitCode:0,cleanupFailed:false,cleanupUncertain:false};
test('palette is explicit, searchable, preserves literal prompts and delegates only fixed UI intents',async()=>{
  const calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args)=>{calls.push([...args]);return done;});
  await s.submit('/doctor');assert.deepEqual(calls,[['--','/doctor']]);
  assert.equal(s.openPalette(),true);assert.equal(s.submit('not sent'),undefined);
  s.filterPalette('settings autenticacion');assert.equal(paletteMatches(s.palette!.query).length,1);
  for(const width of [40,80,120]){
    const frame=renderShell(s,width,12,{title:'GEAR',workspace:'fixture',inputLine:'> '});
    assert.equal(frame.lines.length,12);
    assert.ok(frame.lines.every(line=>visibleWidth(line)<=width));
    assert.match(frame.lines.join('\n'),/COMANDOS/);
  }
  await s.choosePalette();assert.equal(s.view,'settings');
  assert.deepEqual(calls.at(-1),['doctor','--json']);
  assert.equal(s.settingsCenter?.section,1);
  assert.equal(s.openPalette(),true);s.filterPalette('nonexistent');s.choosePalette();
  assert.ok(s.palette);assert.equal(calls.length,2);s.closePalette();
  s.openPalette();s.filterPalette('/recover');await s.choosePalette();
  assert.equal(s.view,'history');assert.deepEqual(calls.at(-1),['workflows']);
});
test('session metrics use validated sample of task runs without local query or prompt content',async()=>{
  const s=new TuiSession(parseLaunch([]),async(_args,p)=>{
    const t=createTelemetry('direct',e=>p.observe?.({kind:'observation',event:e}));
    t.operation({operation:'direct',status:'started',attempt:1,model:{provider:'openai',modelId:'fixture',authMode:'pi-subscription'}});
    t.operation({operation:'direct',status:'completed',attempt:1,durationMs:4,usage:{reportedTokens:7,unknownUsage:0,messages:1}});
    t.finish({...done,abortedDuringWork:false});return done;
  });
  for(let i=0;i<MAX_SESSION_RUNS+1;i++)await s.submit('PRIVATE_PROMPT');
  assert.equal(s.sessionMetrics.completed,MAX_SESSION_RUNS+1);
  assert.equal(s.sessionMetrics.retained,MAX_SESSION_RUNS);
  assert.equal(s.sessionMetrics.omitted,1);
  assert.equal(s.sessionMetrics.report().modelMetrics.total.reportedTokens,7*MAX_SESSION_RUNS);
  assert.doesNotMatch(JSON.stringify(s.sessionMetrics.report()),/PRIVATE_PROMPT/);
  s.openPalette();s.filterPalette('/session-metrics');s.choosePalette();
  assert.equal(s.liveMetrics,true);
  assert.match(metricLines(s).join('\n'),/Total conocido: desconocido/);
  assert.match(metricLines(s).join('\n'),/openai\/fixture/);
  s.openPalette();s.filterPalette('/doctor');await s.choosePalette();
  assert.equal(s.sessionMetrics.completed,MAX_SESSION_RUNS+1);
});
test('empty or incomplete session sample never claims complete consumption',()=>{
  const m=new SessionMetricsSample();m.start();m.finish();
  assert.equal(m.omitted,1);assert.equal(m.retained,0);
  const t=createTelemetry('direct',e=>m.observe(e));
  t.operation({operation:'direct',attempt:1,status:'started'});m.finish();
  assert.equal(m.report().modelMetrics.excludedRuns,1);
  assert.equal(m.report().modelMetrics.total.totalTokens,null);
});
test('palette cannot open during task and does not authorize execution',async()=>{
  let release=()=>{};const pending=new Promise<void>(resolve=>{release=resolve;});
  const s=new TuiSession(parseLaunch([]),async()=>{await pending;return done;});
  const running=s.submit('task');assert.equal(s.openPalette(),false);release();await running;
  assert.equal(s.openPalette(),true);s.closePalette();
});
