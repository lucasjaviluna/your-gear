import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireWorkspaceLock, workspaceLockStatus } from '../src/reliability/workspace-lock.ts';
import { effectBaseline, inspectReconciliation } from '../src/reliability/reconciliation.ts';
import { describeFailure } from '../src/reliability/failure.ts';
import { collectContext } from '../src/context-engine.ts';
import { createWorkflowJournal, inspectWorkflow } from '../src/workflow-journal.ts';
import { prepareRecovery, assertRecoverySource } from '../src/workflow-recovery.ts';
import { createRequest } from '../src/request.ts';

function fixture(t:{after:(fn:()=>void)=>void}){
  const root=mkdtempSync(join(tmpdir(),'gear-resilience-'));
  const cwd=join(root,'workspace'),other=join(root,'other'),agentDir=join(root,'user');
  mkdirSync(cwd);mkdirSync(other);
  writeFileSync(join(cwd,'a.ts'),'const a = "PRIVATE_CONTENT";');
  writeFileSync(join(cwd,'b.ts'),'const b = 1;');
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  return {cwd,other,agentDir};
}

test('workspace lock excludes same canonical directory and releases idempotently',t=>{
  const {cwd,other,agentDir}=fixture(t);
  assert.equal(workspaceLockStatus(cwd,agentDir).status,'free');
  const lock=acquireWorkspaceLock(cwd,agentDir);
  const separate=acquireWorkspaceLock(other,agentDir);
  try{
    assert.equal(workspaceLockStatus(cwd,agentDir).status,'locked');
    assert.throws(()=>acquireWorkspaceLock(join(cwd,'.'),agentDir),e=>describeFailure(e).code==='workspace-busy');
  }finally{lock.release();separate.release();}
  lock.release();
  assert.equal(workspaceLockStatus(cwd,agentDir).status,'free');
  acquireWorkspaceLock(cwd,agentDir).release();
});

test('pre-cancelled acquisition and changed owner do not remove another lock',t=>{
  const {cwd,agentDir}=fixture(t);
  const controller=new AbortController();controller.abort();
  assert.throws(()=>acquireWorkspaceLock(cwd,agentDir,controller.signal),e=>describeFailure(e).code==='cancelled');
  assert.equal(workspaceLockStatus(cwd,agentDir).status,'free');
  const lock=acquireWorkspaceLock(cwd,agentDir);
  const {path}=workspaceLockStatus(cwd,agentDir);
  writeFileSync(join(path,'owner.json'),'invalid');
  assert.throws(()=>lock.release(),e=>describeFailure(e).code==='workspace-lock-uncertain');
  assert.equal(workspaceLockStatus(cwd,agentDir).status,'uncertain');
  assert.throws(()=>acquireWorkspaceLock(cwd,agentDir),e=>describeFailure(e).code==='workspace-busy');
});

test('a separate process holding the lock excludes another; killed owner is never auto-stolen', {timeout:15000}, async t=>{
  const {cwd,agentDir}=fixture(t);
  const moduleUrl=new URL('../src/reliability/workspace-lock.ts',import.meta.url).href;
  const script='const m=await import('+JSON.stringify(moduleUrl)+');m.acquireWorkspaceLock(process.argv[1],process.argv[2]);console.log("READY");setInterval(()=>{},1000);';
  const child=spawn(process.execPath,['--experimental-strip-types','--input-type=module','-e',script,cwd,agentDir],{stdio:['ignore','pipe','pipe']});
  let output='';
  const exited=once(child,'exit');
  try{
    await new Promise<void>((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('Child startup timed out')),5000);
      child.stdout!.on('data',chunk=>{output+=chunk.toString();if(output.includes('READY')){clearTimeout(timer);resolve();}});
      child.once('error',error=>{clearTimeout(timer);reject(error);});
      child.once('exit',()=>{clearTimeout(timer);reject(new Error('Child exited before readiness'));});
    });
    assert.throws(()=>acquireWorkspaceLock(cwd,agentDir),e=>describeFailure(e).code==='workspace-busy');
    child.kill('SIGKILL');
    await exited;
    assert.equal(workspaceLockStatus(cwd,agentDir).status,'locked');
    assert.throws(()=>acquireWorkspaceLock(cwd,agentDir),e=>describeFailure(e).code==='workspace-busy');
  }finally{
    if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await exited;}
  }
});

function baselineJournal(cwd:string,agentDir:string){
  const journal=createWorkflowJournal(cwd,agentDir,createRequest('task','fixture'));
  for(const phase of ['classifying','route-review','context-review','planning','plan-review','execution-review'] as const)journal.transition(phase);
  journal.record({kind:'effect-baseline',files:effectBaseline(collectContext(cwd,['a.ts','b.ts']))});
  journal.transition('executing');
  return journal;
}

test('local reconciliation compares selected fingerprints without disclosing contents or claiming completion',t=>{
  const {cwd,agentDir}=fixture(t),journal=baselineJournal(cwd,agentDir);
  journal.finish('failed');journal.close();
  writeFileSync(join(cwd,'a.ts'),'changed');
  writeFileSync(join(cwd,'c.ts'),'new');
  const historical=inspectWorkflow(cwd,agentDir,journal.id);
  const report=inspectReconciliation(cwd,agentDir,journal.id,['a.ts','b.ts','c.ts','missing.ts']);
  assert.deepEqual(report.files.map(f=>f.status),['changed','unchanged','not-recorded','unavailable']);
  assert.equal(report.effectsMayHaveOccurred,true);
  assert.equal(report.executionReturned,false);
  assert.equal(report.unreviewedBaselineFiles,0);
  assert.equal(report.conclusion,'manual-review-required');
  assert.doesNotMatch(JSON.stringify(historical),/PRIVATE_CONTENT|a\.ts|b\.ts/);
  assert.deepEqual(inspectWorkflow(cwd,agentDir,journal.id),historical);
});

test('closed partial task may be linked to new attempt only after fresh review; stale context blocks',async t=>{
  const {cwd,agentDir}=fixture(t),journal=baselineJournal(cwd,agentDir);
  journal.record({kind:'tool-approval',approved:true});
  journal.finish('cancelled');journal.close();
  const input={cwd,agentDir,id:journal.id,remaining:'Only pending work',files:['a.ts']};
  const original=inspectWorkflow(cwd,agentDir,journal.id);
  await assert.rejects(prepareRecovery(input,async()=>{writeFileSync(join(cwd,'a.ts'),'modified during review');return 's';}),/contexto de recuperación cambió/);
  const link=await prepareRecovery(input,async preview=>{assert.match(preview,/"status":"changed"/);return 's';});
  assert.ok(link);assertRecoverySource(cwd,agentDir,link);
  const child=createWorkflowJournal(cwd,agentDir,createRequest('task','remaining'));
  try{child.record({kind:'recovery',...link});}finally{child.close();}
  assert.deepEqual(inspectWorkflow(cwd,agentDir,journal.id),original);
  assert.ok(!inspectWorkflow(cwd,agentDir,child.id).events.some(e=>'metadata' in e&&e.metadata.kind==='tool-approval'));
});

test('legacy evidence remains unknown and SDD cannot downgrade recovery to task',async t=>{
  const {cwd,agentDir}=fixture(t);
  const legacy=createWorkflowJournal(cwd,agentDir);legacy.close();
  assert.equal(inspectReconciliation(cwd,agentDir,legacy.id,['a.ts']).files[0].status,'not-recorded');
  const sdd=createWorkflowJournal(cwd,agentDir,createRequest('auto','sdd'));
  try{
    sdd.transition('classifying');sdd.transition('route-review');
    sdd.record({kind:'route',recommended:'sdd',decision:'sdd'});
    sdd.transition('context-review');sdd.record({kind:'external-inspection'});sdd.finish('cancelled');
  }finally{sdd.close();}
  assert.equal(inspectWorkflow(cwd,agentDir,sdd.id).effectsMayHaveOccurred,true);
  await assert.rejects(prepareRecovery({cwd,agentDir,id:sdd.id,remaining:'pending',files:['a.ts']},async()=>assert.fail('must not ask')),/No se recupera SDD como task/);
});

test('CLI status and reconcile are read-only; occupied workspace blocks direct before model auth', {timeout:20000}, t=>{
  const {cwd,agentDir}=fixture(t),home=join(agentDir,'home');
  mkdirSync(home,{recursive:true});
  const actualAgentDir=join(home,'.your-gear');
  const journal=baselineJournal(cwd,actualAgentDir);journal.finish('failed');journal.close();
  const lock=acquireWorkspaceLock(cwd,actualAgentDir);
  const cli=fileURLToPath(new URL('../src/cli.ts',import.meta.url));
  const run=(args:string[])=>spawnSync(process.execPath,['--experimental-strip-types',cli,...args],{
    cwd,encoding:'utf8',timeout:5000,env:{...process.env,HOME:home,USERPROFILE:home,YOUR_GEAR_AUTH_MODE:'pi-subscription',YOUR_GEAR_PROVIDER:'openai'},
  });
  try{
    const status=run(['workspace','status']);
    assert.equal(status.status,0,status.stderr);assert.equal(JSON.parse(status.stdout).status,'locked');
    const report=run(['workflow','reconcile',journal.id,'--context','a.ts']);
    assert.equal(report.status,0,report.stderr);assert.equal(JSON.parse(report.stdout).files[0].status,'unchanged');
    const blocked=run(['Respondé hola']);assert.equal(blocked.status,1,blocked.stderr);
    assert.match(blocked.stderr,/"code":"workspace-busy"/);
    assert.equal(workspaceLockStatus(cwd,actualAgentDir).status,'locked');
  }finally{lock.release();}
  assert.equal(workspaceLockStatus(cwd,actualAgentDir).status,'free');
});
