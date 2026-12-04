import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,rmSync,existsSync,readdirSync,readFileSync,writeFileSync,utimesSync,mkdirSync,linkSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createTelemetry,optInTelemetry,type TelemetryEvent} from '../src/telemetry/events.ts';
import {createTelemetryStorage,readStorageLimits,readTelemetryHistory,pruneTelemetry,MAX_RUN_EVENTS,MAX_RUN_BYTES} from '../src/telemetry/storage.ts';
import {runTelemetryCommand} from '../src/telemetry/commands.ts';

const done={exitCode:0,cleanupUncertain:false,cleanupFailed:false,abortedDuringWork:false};
const limits={maxRuns:64,retentionDays:30};
function fixture(t:{after:(fn:()=>void)=>void}){
  const dir=mkdtempSync(join(tmpdir(),'gear-storage-')),agentDir=join(dir,'.your-gear');
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  return {dir,agentDir,root:join(agentDir,'telemetry')};
}
function record(agentDir:string,finish=true,options=limits){
  let warnings=0;
  const writer=createTelemetryStorage(agentDir,options,()=>warnings++);
  const events:TelemetryEvent[]=[];
  const telemetry=createTelemetry('classification',e=>{events.push(e);writer.append(e);});
  telemetry.operation({operation:'classifier',status:'started',attempt:1,model:{provider:'openai',modelId:'PRIVATE_CUSTOM_MODEL',authMode:'pi-subscription'}});
  telemetry.operation({operation:'classifier',status:'completed',attempt:1,durationMs:5,usage:{reportedTokens:10,unknownUsage:0,messages:1}});
  if(finish)telemetry.finish(done);
  writer.close();
  return {runId:events[0].runId,events,warnings};
}
test('storage is lazy, opt-in, private JSONL; standalone queries do not create files',()=>{
  assert.deepEqual(readStorageLimits({}),limits);
  assert.deepEqual(readStorageLimits({YOUR_GEAR_TELEMETRY_MAX_RUNS:'5',YOUR_GEAR_TELEMETRY_RETENTION_DAYS:'7'}),{maxRuns:5,retentionDays:7});
  for(const v of ['0','65','1e1',' 2','PRIVATE'])assert.throws(()=>readStorageLimits({YOUR_GEAR_TELEMETRY_MAX_RUNS:v}),/inválidos/);
});
test('persist only structured events, finalization and reports preserve existing metrics',t=>{
  const f=fixture(t);
  assert.equal(readTelemetryHistory(f.agentDir).report,null);
  assert.equal(existsSync(f.agentDir),false);
  const writer=createTelemetryStorage(f.agentDir,limits,()=>assert.fail('unexpected warning'));
  assert.equal(optInTelemetry({},['PRIVATE_PROMPT'],()=>assert.fail(),e=>writer.append(e)),undefined);
  assert.equal(existsSync(f.agentDir),false);
  const a=record(f.agentDir);
  assert.equal(a.warnings,0);
  const path=join(f.root,a.runId+'.jsonl');
  const contents=readFileSync(path,'utf8');
  assert.deepEqual(contents.trim().split('\n').map(l=>JSON.parse(l)),a.events);
  assert.equal(readdirSync(f.root).length,1);
  const history=readTelemetryHistory(f.agentDir);
  assert.equal(history.files[0].state,'finalized');
  assert.equal(history.pending,0);assert.equal(history.unreadable,0);
  assert.equal(history.report?.modelMetrics.total.totalTokens,10);
  assert.equal(history.report?.workflowMetrics.coveredRuns,1);
  assert.equal(readTelemetryHistory(f.agentDir,{runId:a.runId}).report?.runs,1);
  assert.throws(()=>readTelemetryHistory(f.agentDir,{runId:'../PRIVATE'}),/ID de telemetría inválido/);
});
test('crash prefix and quota never delete pending runs or alter emitter outcome',t=>{
  const f=fixture(t),a=record(f.agentDir,false,{...limits,maxRuns:1});
  const path=join(f.root,a.runId+'.open.jsonl');
  const old=new Date(Date.now()-40*86400000);
  utimesSync(path,old,old);
  const b=record(f.agentDir,true,{...limits,maxRuns:1});
  assert.equal(b.warnings,1);
  assert.equal(existsSync(path),true);
  assert.equal(existsSync(join(f.root,b.runId+'.jsonl')),false);
  const history=readTelemetryHistory(f.agentDir);
  assert.equal(history.pending,1);assert.equal(history.report?.totals.incomplete,1);
  assert.equal(history.report?.modelMetrics.includedRuns,0);
  assert.deepEqual(pruneTelemetry(f.agentDir,1),{removed:0,pending:1});
});
test('retention only removes expired finalized files, query filters by modification time',t=>{
  const f=fixture(t),a=record(f.agentDir),b=record(f.agentDir);
  const old=new Date(Date.now()-40*86400000);
  utimesSync(join(f.root,a.runId+'.jsonl'),old,old);
  assert.equal(readTelemetryHistory(f.agentDir,{days:7}).report?.runs,1);
  const c=record(f.agentDir,true,{maxRuns:2,retentionDays:30});
  assert.equal(c.warnings,0);
  assert.equal(existsSync(join(f.root,a.runId+'.jsonl')),false);
  assert.equal(existsSync(join(f.root,b.runId+'.jsonl')),true);
  assert.equal(readTelemetryHistory(f.agentDir).report?.runs,2);
});
test('bounded append stops once at event limit, leaves inspectable partial trace',t=>{
  const f=fixture(t);let warnings=0;
  const writer=createTelemetryStorage(f.agentDir,limits,()=>warnings++);
  const telemetry=createTelemetry('classification',e=>writer.append(e));
  for(let i=0;i<MAX_RUN_EVENTS+5;i++)telemetry.workflow({kind:'tool-observation',tool:'read',outcome:'started'});
  telemetry.finish(done);writer.close();
  assert.equal(warnings,1);
  const history=readTelemetryHistory(f.agentDir);
  assert.equal(history.pending,1);assert.equal(history.report?.events,MAX_RUN_EVENTS);
  assert.equal(history.report?.totals.incomplete,1);
  assert.ok(history.files[0].bytes<=MAX_RUN_BYTES);
});
test('malformed and hardlinked managed files are not used or deleted; a busy allocation lock fails safely',t=>{
  const f=fixture(t),a=record(f.agentDir),b=record(f.agentDir);
  const ap=join(f.root,a.runId+'.jsonl'),bp=join(f.root,b.runId+'.jsonl');
  writeFileSync(ap,'PRIVATE_INVALID_JSON');
  linkSync(bp,join(f.dir,'outside.jsonl'));
  const history=readTelemetryHistory(f.agentDir);
  assert.equal(history.unreadable,2);assert.equal(history.report,null);
  mkdirSync(join(f.root,'.allocation-lock'));
  assert.equal(record(f.agentDir).warnings,1);
  assert.throws(()=>pruneTelemetry(f.agentDir,1),/no disponible/);
  assert.equal(readFileSync(ap,'utf8'),'PRIVATE_INVALID_JSON');
});
test('commands query without model, reject unsupported flags and return partial status',async t=>{
  const f=fixture(t);
  const ports={agentDir:f.agentDir,signal:new AbortController().signal,interactive:false,approve:async()=>assert.fail('unexpected approval')};
  assert.equal((await runTelemetryCommand(['list'],ports)).exitCode,0);
  assert.equal(existsSync(f.agentDir),false);
  const a=record(f.agentDir);
  const show=await runTelemetryCommand(['show',a.runId],ports);
  assert.equal(show.exitCode,0);
  record(f.agentDir,false);
  assert.equal((await runTelemetryCommand(['report'],ports)).exitCode,2);
  assert.equal((await runTelemetryCommand(['export','json'],ports)).exitCode,2);
  await assert.rejects(runTelemetryCommand(['export','otlp','--endpoint','http://127.0.0.1:4318/v1/metrics'],ports),/No se envía/);
  await assert.rejects(runTelemetryCommand(['list','--days','0'],ports),/inválidos/);
  await assert.rejects(runTelemetryCommand(['prune'],ports),/Uso/);
});
