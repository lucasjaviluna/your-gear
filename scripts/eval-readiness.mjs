// Synthetic local resource/stress baseline, no model, credentials or external service.
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {performance} from 'node:perf_hooks';
import {collectContext} from '../dist/context-engine.js';
import {authorizeTool} from '../dist/policy.js';
import {acquireWorkspaceLock,workspaceLockStatus} from '../dist/reliability/workspace-lock.js';
import {createTelemetry} from '../dist/telemetry/events.js';
import {createTelemetryStorage,readTelemetryHistory,MAX_STORED_RUNS,MAX_RUN_EVENTS,MAX_RUN_BYTES} from '../dist/telemetry/storage.js';
import {TuiSession,parseLaunch,MAX_TEXT} from '../dist/tui/session.js';
const root=mkdtempSync(join(tmpdir(),'gear-readiness-'));
const cwd=join(root,'workspace'),agent=join(root,'agent');
const done={exitCode:0,cleanupFailed:false,cleanupUncertain:false,abortedDuringWork:false};
const cases=[];
const now=()=>performance.now();
async function measure(id,iterations,action){
  const timings=[],cpuStart=process.cpuUsage(),memStart=process.memoryUsage(),start=now();
  let rssMax=memStart.rss;
  for(let i=0;i<iterations;i++){
    const t=now();await action(i);timings.push(now()-t);rssMax=Math.max(rssMax,process.memoryUsage().rss);
  }
  const cpu=process.cpuUsage(cpuStart),mem=process.memoryUsage();
  timings.sort((a,b)=>a-b);
  const p=q=>timings[Math.ceil(q*timings.length)-1];
  cases.push({id,iterations,elapsedMs:now()-start,p50Ms:p(.5),p95Ms:p(.95),cpuUserMs:cpu.user/1000,cpuSystemMs:cpu.system/1000,
    rssStartBytes:memStart.rss,rssEndBytes:mem.rss,rssSampleMaxBytes:rssMax,heapDeltaBytes:mem.heapUsed-memStart.heapUsed});
}
try{
  mkdirSync(cwd);mkdirSync(agent,{mode:0o700});
  const files=Array.from({length:8},(_,i)=>'file'+i+'.ts');
  for(const file of files)writeFileSync(join(cwd,file),'// '+ 'x'.repeat(500)+'\n');
  await measure('context-eight-files',100,()=>{
    const result=collectContext(cwd,files);assert.equal(result.entries.length,8);
  });
  await measure('approval-revalidation',100,async()=>{
    const call={cwd,toolName:'write',input:{path:files[0],content:'synthetic'}};
    assert.equal(await authorizeTool(call,async()=>true),undefined);
    assert.equal((await authorizeTool(call,async()=>false))?.block,true);
  });
  // Independent OS processes contend with a held lock, then reacquire after release.
  const worker=fileURLToPath(new URL('./readiness-lock-worker.mjs',import.meta.url));
  const child=async expected=>{
    const env={...process.env};delete env.NODE_OPTIONS;delete env.NODE_PATH;delete env.NODE_TEST_CONTEXT;
    const r=await promisify(execFile)(process.execPath,[worker,cwd,agent],{env,timeout:10000,maxBuffer:16384,windowsHide:true});
    assert.equal(r.stdout.trim(),expected);
  };
  await measure('workspace-cross-process-contention',2,async()=>{
    const lock=acquireWorkspaceLock(cwd,agent);
    try{assert.equal(workspaceLockStatus(cwd,agent).status,'locked');await Promise.all(Array.from({length:4},()=>child('busy')));}
    finally{lock.release();}
    await child('acquired');assert.equal(workspaceLockStatus(cwd,agent).status,'free');
  });
  function record(events=0){
    let warnings=0;
    const w=createTelemetryStorage(agent,{maxRuns:MAX_STORED_RUNS,retentionDays:30},()=>warnings++);
    const t=createTelemetry('direct',e=>w.append(e));
    for(let i=0;i<events;i++)t.workflow({kind:'tool-observation',tool:'read',outcome:'started'});
    t.finish(done);w.close();return warnings;
  }
  await measure('telemetry-finalization',MAX_STORED_RUNS-1,()=>assert.equal(record(),0));
  await measure('telemetry-event-quota',1,()=>assert.equal(record(MAX_RUN_EVENTS+5),1));
  await measure('telemetry-full-history',10,()=>{
    const h=readTelemetryHistory(agent);assert.equal(h.files.length,MAX_STORED_RUNS);assert.equal(h.pending,1);assert.equal(h.unreadable,0);
    assert.equal(h.report?.totals.complete,MAX_STORED_RUNS-1);assert.equal(h.report?.totals.incomplete,1);
    assert.ok(h.files.every(f=>f.bytes<=MAX_RUN_BYTES));
  });
  assert.equal(record(),1,'quota must preserve pending runs');
  await measure('tui-long-stream-cancel',5,async()=>{
    let finish,streamed;
    const hold=new Promise(resolve=>{finish=resolve;});
    const ready=new Promise(resolve=>{streamed=resolve;});
    const session=new TuiSession(parseLaunch([]),async(_args,p,c)=>{
      for(let i=0;i<1024;i++)p.observe?.({kind:'text',channel:'output',text:'x'.repeat(1024)});
      streamed(true);
      await hold;assert.equal(c.signal.aborted,true);return {...done,exitCode:130};
    });
    const run=session.submit('synthetic');assert.ok(run);
    try{
      // submit schedules the runner asynchronously. Wait for the producer,
      // not a timer or a guess about scheduling; fail if it settles early.
      assert.equal(await Promise.race([ready,run.then(()=>false)]),true,'stream producer must reach its cleanup barrier');
      assert.equal(session.output.truncated,true,'stream must exceed the output cap');
      assert.equal(session.output.text.length,MAX_TEXT);
      session.cancel();assert.equal(session.active,true);assert.equal(session.submit('blocked'),undefined);
    }finally{
      session.cancel();finish();await run;
    }
    assert.equal(session.active,false);assert.equal(session.result?.exitCode,130);
  });
  console.log(JSON.stringify({schema:1,kind:'synthetic-local-baseline',date:new Date().toISOString(),platform:process.platform,arch:process.arch,node:process.versions.node,
    cases,limits:{telemetryRuns:MAX_STORED_RUNS,telemetryEvents:MAX_RUN_EVENTS,telemetryBytes:MAX_RUN_BYTES,tuiTextChars:MAX_TEXT},
    notes:'CPU and RSS of parent process only; RSS sampled between iterations, not peak. No latency SLA, real model or terminal benchmark.'},null,2));
}finally{rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
