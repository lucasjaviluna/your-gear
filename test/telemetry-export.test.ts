import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer,type RequestListener} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createTelemetry} from '../src/telemetry/events.ts';
import {createTelemetryStorage,readTelemetryHistory} from '../src/telemetry/storage.ts';
import {aggregateExport,buildOtlp,parseOtlpEndpoint,sendOtlp} from '../src/telemetry/export.ts';
import {runTelemetryCommand} from '../src/telemetry/commands.ts';

function fixture(t:{after:(fn:()=>void)=>void},complete=true,knownUsage=true){
  const root=mkdtempSync(join(tmpdir(),'gear-export-')),agentDir=join(root,'.your-gear');
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const writer=createTelemetryStorage(agentDir,{maxRuns:64,retentionDays:30},()=>assert.fail('storage failed'));
  const telemetry=createTelemetry('classification',e=>writer.append(e));
  telemetry.operation({operation:'classifier',status:'started',attempt:1,model:{provider:'openai',modelId:'PRIVATE_CUSTOM_MODEL',authMode:'pi-subscription'}});
  telemetry.operation({operation:'classifier',status:'completed',attempt:1,durationMs:5,
    usage:knownUsage?{reportedTokens:10,unknownUsage:0,messages:1}:{reportedTokens:0,unknownUsage:1,messages:0}});
  telemetry.workflow({kind:'human-gate',gate:'approval',outcome:'affirmed',durationMs:3});
  if(complete)telemetry.finish({exitCode:0,cleanupFailed:false,cleanupUncertain:false,abortedDuringWork:false});
  writer.close();
  return {agentDir,history:readTelemetryHistory(agentDir)};
}
async function serve(t:{after:(fn:()=>Promise<void>)=>void},handler:RequestListener){
  const server=createServer(handler);
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();
  if(!address||typeof address==='string')throw Error('No test port');
  t.after(()=>new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();}));
  return 'http://127.0.0.1:'+address.port+'/v1/metrics';
}
const ports=()=>({interactive:true,signal:new AbortController().signal,approve:async()=>true});
test('exports only aggregate counts, never run IDs or selected model labels; OTLP uses snapshot gauges',t=>{
  const {history}=fixture(t);
  const summary=aggregateExport(history),payload=buildOtlp(history,1234);
  const text=JSON.stringify({summary,payload});
  assert.doesNotMatch(text,/PRIVATE_CUSTOM_MODEL|runId|requestId|workflowId|openai|pi-subscription/);
  assert.doesNotMatch(text,new RegExp(history.files[0].runId));
  assert.equal(summary.models?.total.totalTokens,10);
  const metrics=payload.resourceMetrics[0].scopeMetrics[0].metrics;
  assert.ok(metrics.every(m=>m.gauge.dataPoints[0].timeUnixNano==='1234000000'));
  assert.equal(metrics.find(m=>m.name==='your_gear.sample.model.total_tokens')?.gauge.dataPoints[0].asInt,'10');
  assert.equal(metrics.find(m=>m.name==='your_gear.sample.gate.approval.affirmed')?.gauge.dataPoints[0].asInt,'1');
  assert.equal(new Set(metrics.map(m=>m.name)).size,metrics.length);
});
test('missing usage is never exported as known total, missing coverage is not represented as zero activity',t=>{
  const {history}=fixture(t,true,false);
  const metrics=buildOtlp(history).resourceMetrics[0].scopeMetrics[0].metrics;
  assert.equal(aggregateExport(history).models?.total.totalTokens,null);
  assert.equal(metrics.some(m=>m.name==='your_gear.sample.model.total_tokens'),false);
  const partial=fixture(t,false).history;
  assert.equal(aggregateExport(partial).models,null);
  assert.equal(aggregateExport(partial).workflow,null);
  assert.equal(buildOtlp(partial).resourceMetrics[0].scopeMetrics[0].metrics.some(m=>m.name.includes('.model.attempts')),false);
});
test('endpoint validation permits explicit HTTPS and literal loopback HTTP only',()=>{
  for(const value of ['https://collector.example.org/v1/metrics','http://127.0.0.1:4318/v1/metrics','http://127.0.0.1:80/v1/metrics'])
    assert.doesNotThrow(()=>parseOtlpEndpoint(value));
  for(const value of ['http://localhost:4318/v1/metrics','http://collector.example.org/v1/metrics','http://127.1:4318/v1/metrics',
    'http://127.0.0.1:4318/v1/traces','http://127.0.0.1:4318/v1/metrics?','https://example.org/v1/metrics#','https://user:secret@example.org/v1/metrics',
    'https://example.org/v1/metrics?token=PRIVATE','https://example.org/v1/metrics/','file:///v1/metrics',' https://example.org/v1/metrics'])
    assert.throws(()=>parseOtlpEndpoint(value),/Destino OTLP inválido/);
});
test('explicit approval precedes exact one-shot POST; noninteractive/rejected requests never reach the server',async t=>{
  const {history}=fixture(t);let requests=0,body='',preview='';
  const endpoint=await serve(t,(req,res)=>{
    requests++;assert.equal(req.method,'POST');assert.equal(req.url,'/v1/metrics');
    assert.equal(req.headers.authorization,undefined);
    assert.equal(req.headers['content-type'],'application/json');
    req.on('data',chunk=>{body+=chunk.toString();});
    req.on('end',()=>{res.writeHead(200,{'content-type':'application/json'});res.end('{}');});
  });
  await assert.rejects(sendOtlp(history,endpoint,{...ports(),interactive:false}),/terminal interactiva/);
  assert.equal((await sendOtlp(history,endpoint,{...ports(),approve:async()=>false})).status,'rejected');
  assert.equal(requests,0);
  const result=await sendOtlp(history,endpoint,{...ports(),approve:async p=>{assert.equal(requests,0);preview=p;return true;}});
  assert.equal(result.status,'sent');assert.equal(requests,1);
  assert.ok(preview.endsWith(body));assert.ok(preview.includes(endpoint));
  assert.doesNotMatch(body,/PRIVATE_CUSTOM_MODEL/);
  assert.doesNotMatch(JSON.stringify(result),/127\.0\.0\.1/);
});
test('redirect, partial success, invalid or oversized response and HTTP failure are not retried or echoed',async t=>{
  const {history}=fixture(t);let requests=0,mode='redirect';
  const endpoint=await serve(t,(req,res)=>{
    requests++;req.resume();
    if(mode==='redirect'){res.writeHead(307,{location:'/PRIVATE_REDIRECT'});res.end();return;}
    if(mode==='failure'){res.writeHead(503,{'content-type':'application/json'});res.end('{"message":"PRIVATE_FAILURE"}');return;}
    res.writeHead(200,{'content-type':'application/json'});
    if(mode==='partial')res.end('{"partialSuccess":{"rejectedDataPoints":"1","errorMessage":"PRIVATE_PARTIAL"}}');
    else if(mode==='oversized')res.end('x'.repeat(16385));
    else res.end('PRIVATE_INVALID');
  });
  for(const next of ['redirect','failure','partial','oversized','invalid']){
    mode=next;const before=requests;
    await assert.rejects(sendOtlp(history,endpoint,ports()),error=>error instanceof Error&&/no confirmada/.test(error.message)&&!/PRIVATE_/.test(error.message));
    assert.equal(requests,before+1);
  }
});
test('cancellation before or during approval and incomplete samples fail without contacting destination',async t=>{
  const {history}=fixture(t);let calls=0;
  const endpoint=await serve(t,(req,res)=>{calls++;res.end('{}');});
  const c=new AbortController();c.abort();
  await assert.rejects(sendOtlp(history,endpoint,{...ports(),signal:c.signal}),/cancelada/);
  const after=new AbortController();
  await assert.rejects(sendOtlp(history,endpoint,{...ports(),signal:after.signal,approve:async()=>{after.abort();return true;}}),/cancelada/);
  await assert.rejects(sendOtlp(fixture(t,false).history,endpoint,ports()),/completas y legibles/);
  assert.equal(calls,0);
});
test('CLI local export never asks or sends; network requires complete sample and explicit gate',async t=>{
  const {agentDir}=fixture(t);
  const options={agentDir,...ports(),interactive:false,approve:async()=>assert.fail('no approval expected')};
  assert.equal((await runTelemetryCommand(['export','json','--days','1'],options)).exitCode,0);
  assert.equal((await runTelemetryCommand(['export','otlp'],options)).exitCode,0);
  await assert.rejects(runTelemetryCommand(['export','json','--endpoint','https://collector.example.org/v1/metrics'],options),/Uso/);
  await assert.rejects(runTelemetryCommand(['export','otlp','--endpoint','https://collector.example.org/v1/metrics'],options),/terminal interactiva/);
});
