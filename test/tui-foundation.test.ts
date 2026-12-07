import assert from 'node:assert/strict';
import {test} from 'node:test';
import {setImmediate as tick} from 'node:timers/promises';
import {Input,TuiAltScreen,visibleWidth,matchesKey,type Terminal,type Component} from '@earendil-works/pi-tui';
import {runApplication} from '../src/application.ts';
import type {ApplicationPorts,ApplicationResult,ApplicationEvent} from '../src/application-ports.ts';
import {createTelemetry,type TelemetryEvent} from '../src/telemetry/events.ts';
import {TuiSession,parseLaunch,promptArgs,safeText,MAX_GATE,MAX_TEXT} from '../src/tui/session.ts';
import {renderShell,gateLines,terminalTitle} from '../src/tui/layout.ts';
const done:ApplicationResult={exitCode:0,cleanupFailed:false,cleanupUncertain:false};
function ports(events:ApplicationEvent[]=[],output:string[]=[],diagnostic:string[]=[]):ApplicationPorts{
  return {inputTTY:false,outputTTY:false,diagnosticTTY:false,
    output:s=>output.push(s),diagnostic:s=>diagnostic.push(s),observe:e=>events.push(e),
    approve:async()=>assert.fail('headless approval'),ask:async()=>assert.fail('headless ask'),askSetup:async()=>assert.fail('headless setup')};
}
const waitGate=async(session:TuiSession)=>{
  for(let i=0;i<20&&!session.gate;i++)await tick();
  assert.ok(session.gate);return session.gate;
};
test('launch prefixes are explicit and every prompt is a single literal argument',()=>{
  assert.deepEqual(promptArgs(parseLaunch([]),'config model default evil'),['--','config model default evil']);
  assert.deepEqual(promptArgs(parseLaunch(['--auto','--context','src/a file.ts']),'--mcp unexpected'),['--auto','--context','src/a file.ts','--','--mcp unexpected']);
  assert.deepEqual(promptArgs(parseLaunch(['--run-task','--verify-test','test/a.test.cjs']),'task'),['--run-task','--record','--verify-test','test/a.test.cjs','--','task']);
  for(const args of [['--run-task'],['--preview','--auto'],['--auto','--mcp','x'],['--mcp','x','--mcp','y'],['--','hello'],['--auto','--context','--mcp']])assert.throws(()=>parseLaunch(args),/Uso/);
});
test('application owns outcome and preserves CLI output, independent of host process exitCode',async()=>{
  const previous=process.exitCode,events:ApplicationEvent[]=[],output:string[]=[];
  const result=await runApplication(['--help'],ports(events,output));
  assert.equal(result.exitCode,0);assert.match(output.join(''),/Uso: your-gear/);
  assert.deepEqual(events.map(e=>e.kind),['text','settled']);
  assert.equal(process.exitCode,previous);
  const blocked=await runApplication(['--auto','hola'],ports());
  assert.equal(blocked.exitCode,1);
  assert.equal(process.exitCode,previous);
});
test('actual shared runner handles config failure and emits ephemeral observations without persistence',async()=>{
  const saved=process.env.YOUR_GEAR_TIMEOUT_MS,telemetry=process.env.YOUR_GEAR_TELEMETRY,storage=process.env.YOUR_GEAR_TELEMETRY_STORAGE;
  process.env.YOUR_GEAR_TIMEOUT_MS='invalid';delete process.env.YOUR_GEAR_TELEMETRY;delete process.env.YOUR_GEAR_TELEMETRY_STORAGE;
  try{
    const events:ApplicationEvent[]=[],diag:string[]=[];
    const result=await runApplication(['--analyze-only','PRIVATE_PROMPT'],ports(events,[],diag));
    assert.equal(result.exitCode,1);assert.match(diag.join(''),/YOUR_GEAR_TIMEOUT_MS/);
    const observations=events.filter((e):e is Extract<ApplicationEvent,{kind:'observation'}>=>e.kind==='observation').map(e=>e.event);
    assert.deepEqual(observations.map(e=>e.kind),['invocation-start','invocation-end']);
    assert.doesNotMatch(JSON.stringify(observations),/PRIVATE_PROMPT/);
    assert.equal(events.at(-1)?.kind,'settled');
    assert.doesNotMatch(diag.join(''),/Your Gear telemetry:/);
    // Observer failure must not change the outcome.
    assert.equal((await runApplication(['--help'],{...ports(),observe:()=>{throw Error('observer');}})).exitCode,0);
  }finally{
    for(const [key,value] of [['YOUR_GEAR_TIMEOUT_MS',saved],['YOUR_GEAR_TELEMETRY',telemetry],['YOUR_GEAR_TELEMETRY_STORAGE',storage]] as const){
      if(value===undefined)delete process.env[key];else process.env[key]=value;
    }
  }
});
test('exclusive human gate and ID prevent stale/duplicate decisions; route text preserved',async()=>{
  let calls=0;
  const session=new TuiSession(parseLaunch([]),async(args,p,c)=>{
    calls++;assert.deepEqual(args,['--','hello']);
    assert.equal(await p.approve('exact action\nPRIVATE_PREVIEW',c.signal,()=>c.abort()),false);
    const route=await p.ask('route? [simple/task/sdd/clarify]',c.signal,()=>c.abort());
    assert.equal(route,'task');
    return done;
  });
  const first=session.submit('hello');assert.ok(first);
  assert.equal(session.submit('second'),undefined);
  const a=await waitGate(session);
  assert.match(a.description,/PRIVATE_PREVIEW/);
  session.selectNext();assert.equal(session.view,'session');
  assert.equal(session.answer(a.id+1,'s'),false);
  assert.equal(session.answer(a.id,''),true);
  await tick();
  const b=await waitGate(session);assert.notEqual(a.id,b.id);
  assert.equal(session.answer(a.id,'s'),false);
  assert.equal(session.answer(b.id,'task'),true);
  assert.equal(session.answer(b.id,'task'),false);
  assert.equal((await first)?.exitCode,0);assert.equal(calls,1);assert.equal(session.active,false);
});
test('cancellation resolves a pending gate negatively and blocks further runs until real cleanup',async()=>{
  let finishCleanup=()=>{};
  const cleanup=new Promise<void>(resolve=>{finishCleanup=resolve;});
  const session=new TuiSession(parseLaunch([]),async(_args,p,c)=>{
    assert.equal(await p.approve('action',c.signal,()=>c.abort()),false);
    assert.equal(c.signal.aborted,true);
    await cleanup;return {...done,exitCode:130,requestStatus:'cancelled',cleanupUncertain:true};
  });
  const run=session.submit('work')!;
  const gate=await waitGate(session);
  session.cancel();
  assert.equal(session.answer(gate.id,'s'),false);
  assert.equal(session.active,true);assert.equal(session.cancelling,true);
  assert.equal(session.submit('new'),undefined);
  finishCleanup();await run;
  assert.equal(session.result?.cleanupUncertain,true);assert.equal(session.active,false);
});
test('oversized or overlapping gates fail closed, no truncated approval preview',async()=>{
  for(const overlap of [false,true]){
    const s=new TuiSession(parseLaunch([]),async(_args,p,c)=>{
      const cancel=()=>c.abort();
      if(overlap){
        const one=p.approve('first',c.signal,cancel),two=p.approve('second',c.signal,cancel);
        assert.deepEqual(await Promise.all([one,two]),[false,false]);
      }else assert.equal(await p.approve('x'.repeat(MAX_GATE+1),c.signal,cancel),false);
      assert.equal(c.signal.aborted,true);return {...done,exitCode:130};
    });
    await s.submit('work');assert.equal(s.gate,undefined);assert.equal(s.active,false);
  }
});
test('stream fragments, control sequences and bounded memory are rendered as data; observations are ordered',async()=>{
  const s=new TuiSession(parseLaunch([]),async(_args,p)=>{
    const t=createTelemetry('direct',e=>p.observe?.({kind:'observation',event:e}));
    p.observe?.({kind:'text',channel:'output',text:'hello \x1b'});
    p.observe?.({kind:'text',channel:'output',text:']52;c;PRIVATE\x07'});
    t.operation({operation:'direct',status:'started',attempt:1});
    t.operation({operation:'direct',status:'completed',attempt:1,durationMs:1,usage:{reportedTokens:5,unknownUsage:0,messages:1}});
    t.finish({...done,abortedDuringWork:false});
    return done;
  });
  await s.submit('prompt');assert.match(s.output.text,/hello \\u\{1B\}\]52;c;PRIVATE\\u\{7\}/);
  assert.equal(s.observation.reportedTokens,5);assert.equal(s.observation.attempts,1);
  assert.equal(s.observation.gap,false);
  const b=new TuiSession(parseLaunch([]),async(_a,p)=>{
    p.observe?.({kind:'text',channel:'output',text:'a'.repeat(MAX_TEXT+5)});return done;
  });
  await b.submit('prompt');assert.equal(b.output.truncated,true);assert.equal(b.output.text.length,MAX_TEXT);
  assert.doesNotMatch(safeText('\x1b[31m\u202e\u009b'),/[\x1b\u202e\u009b]/);
});
test('duplicate/out-of-order observations are flagged rather than double counted; old run events ignored',async()=>{
  const s=new TuiSession(parseLaunch([]),async(_a,p)=>{
    const events:TelemetryEvent[]=[];const t=createTelemetry('direct',e=>events.push(e));
    t.operation({operation:'direct',status:'started',attempt:1});
    t.operation({operation:'direct',status:'completed',attempt:1,durationMs:1,usage:{reportedTokens:7,unknownUsage:0,messages:1}});
    for(const e of [events[0],events[2],events[1],events[2]])p.observe?.({kind:'observation',event:e});
    return done;
  });
  await s.submit('prompt');assert.equal(s.observation.reportedTokens,7);assert.equal(s.observation.gap,true);
});
test('local views dispatch only explicit read-only queries, navigation does not invoke work',async()=>{
  const calls:string[][]=[];
  const s=new TuiSession(parseLaunch([]),async(args,p)=>{calls.push([...args]);p.observe?.({kind:'text',channel:'output',text:'result'});return done;});
  s.selectNext();s.selectNext();assert.equal(s.view,'history');assert.equal(calls.length,0);
  await s.refresh();assert.deepEqual(calls,[['workflows']]);assert.equal(s.queries.history?.text,'result');
  s.selectNext();await s.refresh();assert.deepEqual(calls[1],['telemetry','report','--days','7']);
  s.selectNext();await s.refresh();assert.deepEqual(calls[2],['doctor','--json']);
});
test('wide/narrow layouts and Unicode never overflow, gate text is reachable without trimming whitespace',async()=>{
  const s=new TuiSession(parseLaunch([]),async(_a,p,c)=>{
    await p.ask('first  spaces\n'+Array.from({length:40},(_,i)=>'Line '+i+' '+('中😀  end '.repeat(12))).join('\n')+'\nLAST',c.signal,()=>c.abort());return done;
  });
  assert.equal(terminalTitle('\x1b[31munsafe'),'YOUR GEAR');
  const options={title:'YOUR GEAR',workspace:'工作区',inputLine:'> prueba',color:false};
  for(const [w,h] of [[120,30],[80,24],[40,12],[20,5]]){
    const frame=renderShell(s,w,h,options);
    assert.ok(frame.lines.length<=h);
    for(const line of frame.lines)assert.ok(visibleWidth(line)<=w,line);
  }
  const run=s.submit('task')!;const gate=await waitGate(s);
  assert.equal(gateLines('abc  def  ',5).join(''),'abc  def  ');
  const wrapped=gateLines('中😀  end '.repeat(12),12);
  assert.ok(wrapped.length>1);
  assert.equal(wrapped.join(''),'中😀  end '.repeat(12));
  assert.ok(wrapped.every(line=>visibleWidth(line)<=12));
  const top=renderShell(s,80,24,{...options,gateOffset:0});assert.ok(top.maxOffset>0);
  assert.match(top.lines.join('\n'),/first  spaces/);
  const bottom=renderShell(s,80,24,{...options,gateOffset:top.maxOffset});
  assert.match(bottom.lines.join('\n'),/LAST/);
  for(const line of bottom.lines)assert.ok(visibleWidth(line)<=80);
  assert.equal(s.answer(gate.id,''),true);await run;
});
/** Spike on actual pinned renderer using virtual terminal, not a mock of Pi's rendering. */
test('Pi TUI 1.6 renderer mounts the shell, receives keyboard and redraws after resize',()=>{
  let columns=100,rows=24,started=0,stopped=0,writes=0,input:((data:string)=>void)|undefined,resize:(()=>void)|undefined;
  const terminal:Terminal={
    start(i,r){started++;input=i;resize=r;},stop(){stopped++;},async drainInput(){},
    write(data){writes+=data.length;},get columns(){return columns;},get rows(){return rows;},kittyProtocolActive:false,
    moveBy(){},hideCursor(){},showCursor(){},clearLine(){},clearFromCursor(){},clearScreen(){},setTitle(){},setProgress(){},setProgramStatus(){},
  };
  const session=new TuiSession(parseLaunch([]),async()=>done);
  const field=new Input({prompt:'> '});field.handleInput('x');assert.equal(field.getValue(),'x');
  const root:Component={render:w=>renderShell(session,w,rows,{title:'YOUR GEAR',workspace:'fixture',inputLine:field.render(w)[0],color:false}).lines,invalidate(){}};
  const tui=new TuiAltScreen(terminal,false,undefined,{mouse:false});
  tui.setLayoutRoot(root);
  const off=tui.addInputListener(data=>{if(matchesKey(data,'tab'))session.selectNext();return {consume:true};});
  try{
    tui.start();tui.renderNow(true);assert.equal(started,1);assert.ok(writes>0);
    const before=writes;input?.('\t');assert.equal(session.view,'plan');
    columns=60;rows=16;resize?.();tui.renderNow(true);assert.ok(writes>before);
  }finally{off();tui.stop({preserveScreen:true});}
  assert.equal(stopped,1);
});

test('explicit recall and checkpoint options remain typed and canonical in task/plan TUI',()=>{
  assert.deepEqual(promptArgs(parseLaunch(['--run-task','--verify-test','a.test.cjs','--recall','retry','--memory','--context-budget','20000','--context-only']),'task'),
    ['--run-task','--record','--memory','--context-budget','20000','--context-only','--recall','retry','--verify-test','a.test.cjs','--','task']);
  assert.deepEqual(promptArgs(parseLaunch(['--plan','--bootstrap']),'task'),['--plan','--bootstrap','--','task']);
  for(const args of [['--plan','--memory'],['--plan','--bootstrap','--recall','retry'],['--plan','--context-budget','30001'],['--auto','--bootstrap']])assert.throws(()=>parseLaunch(args),/Uso/);
});
