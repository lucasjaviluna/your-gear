import {test} from 'node:test';
import assert from 'node:assert/strict';
import {visibleWidth} from '@earendil-works/pi-tui';
import {TuiSession,parseLaunch,MAX_TRANSCRIPT_TURNS} from '../src/tui/session.ts';
import {conversationProjection} from '../src/tui/conversation.ts';
import {renderShell} from '../src/tui/layout.ts';
import {createTelemetry} from '../src/telemetry/events.ts';
const done={exitCode:0,cleanupFailed:false,cleanupUncertain:false};
test('conversation retains bounded visual turns without feeding earlier prompts back to runner',async()=>{
  const calls:string[][]=[];
  const session=new TuiSession(parseLaunch([]),async(args,ports)=>{
    calls.push([...args]);
    ports.observe?.({kind:'text',channel:'output',text:'respuesta \x1b[31m'});
    return done;
  },()=>{},undefined,true);
  for(let i=0;i<MAX_TRANSCRIPT_TURNS+2;i++)await session.submit('solicitud '+i+'\nsegunda línea');
  assert.equal(session.transcript.length,MAX_TRANSCRIPT_TURNS);
  assert.equal(session.transcriptOmitted,1);
  assert.deepEqual(calls.at(-1),['--','solicitud 9\nsegunda línea']);
  const projection=conversationProjection(session);
  assert.match(projection.lines.join('\n'),/solicitud 9/);
  assert.match(projection.lines.join('\n'),/solicitudes anteriores omitidas/);
  assert.doesNotMatch(projection.lines.join('\n'),/\x1b/);
  const classic=new TuiSession(parseLaunch([]),async()=>done);
  await classic.submit('a');await classic.submit('b');assert.equal(classic.transcript.length,0);
});
test('conversation shows observed usage, missing data and full width; legacy and gates remain available',async()=>{
  const session=new TuiSession(parseLaunch([]),async(_args,p)=>{
    const telemetry=createTelemetry('direct',event=>p.observe?.({kind:'observation',event}));
    telemetry.operation({operation:'direct',status:'started',attempt:1});
    telemetry.operation({operation:'direct',status:'completed',attempt:1,durationMs:2,usage:{reportedTokens:7,unknownUsage:1,messages:2}});
    p.observe?.({kind:'text',channel:'output',text:Array.from({length:100},(_,i)=>'fila '+i).join('\n')});
    telemetry.finish({...done,abortedDuringWork:false});
    return done;
  },()=>{},undefined,true);
  assert.match(conversationProjection(session).status,/Tokens reportados: \?/);
  await session.submit('hola');
  assert.equal(session.observation.reportedTokens,7);
  assert.equal(session.observation.unknownUsage,1);
  assert.equal(session.observation.missingUsage,0);
  assert.match(conversationProjection(session).status,/Tokens reportados: 7 \(parcial\)/);
  for(const width of [40,80,120,240]){
    for(const height of [12,24,60]){
      const opts={title:'GEAR',workspace:'fixture',inputLine:'> ',conversation:true,editorLines:['─','> línea','─']};
      const frame=renderShell(session,width,height,opts);
      assert.equal(frame.lines.length,height);
      assert.ok(frame.lines.every(line=>visibleWidth(line)<=width));
      assert.ok(frame.maxOffset>0);
      assert.equal(frame.offset,frame.maxOffset);
      const top=renderShell(session,width,height,{...opts,offset:0});
      assert.equal(top.offset,0);
      assert.match(top.lines.join('\n'),/Tú/);
      assert.doesNotMatch(frame.lines.join('\n'),/INSPECTOR/);
    }
  }
});
