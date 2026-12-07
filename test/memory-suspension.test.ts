import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,realpathSync,rmSync,writeFileSync,readFileSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runDeveloperCommand} from '../src/developer/commands.ts';
import {diagnose} from '../src/developer/doctor.ts';
import {readMemoryConfig} from '../src/memory/config.ts';
import {resolveMemoryCapability} from '../src/connectors/capabilities.ts';
import {memoryWorkspaceKey,parseConnectorPolicy} from '../src/connectors/policy.ts';
import {recallForPlanning} from '../src/memory/recall.ts';
import {runMemoryCommand} from '../src/memory/commands.ts';
import {probeCapability} from '../src/connectors/probe.ts';
import {captureMemory} from '../src/memory/capture.ts';
import {sections,settingsFields,fieldValue,settingsArgs,createSettingsEditor} from '../src/tui/settings-center.ts';

function fixture(t:{after:(fn:()=>void)=>void}){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'gear-suspension-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const agentDir=join(root,'user'),cwd=join(root,'a'),other=join(root,'b');
  for(const p of [agentDir,cwd,other])mkdirSync(p,{mode:0o700});
  const database=join(root,'memory.sqlite'),registry=join(agentDir,'memory.json'),policy=join(agentDir,'connectors.json');
  writeFileSync(database,'existing synthetic DB',{mode:0o600});
  const entry={provider:'ytk',command:process.execPath,project:'fixture',database};
  writeFileSync(registry,JSON.stringify({workspaces:{[cwd]:entry,[other]:{...entry,project:'other'}}}),{mode:0o600});
  const signal=new AbortController().signal;
  const ports={cwd,agentDir,env:{},interactive:true,signal,ask:async()=>'',approve:async()=>true};
  const toggle=(flag:string,workspace=true,at=cwd)=>runDeveloperCommand(['config','connector','memory',flag,...(workspace?['--workspace']:[])],{...ports,cwd:at});
  return {cwd,other,agentDir,database,registry,policy,ports,signal,toggle};
}
test('suspend/reactivate exact registration and database; global deny wins and unrelated workspace preserved',async t=>{
  const f=fixture(t);
  const registry=readFileSync(f.registry,'utf8'),database=readFileSync(f.database,'utf8'),identity=statSync(f.database).ino;
  const original=readMemoryConfig(f.cwd,f.agentDir);
  assert.ok(original);
  await f.toggle('off');
  assert.equal(resolveMemoryCapability(f,'required').resolution.status,'disabled');
  assert.equal(readMemoryConfig(f.cwd,f.agentDir),undefined);
  assert.equal(readMemoryConfig(f.other,f.agentDir)?.project,'other');
  assert.equal(JSON.parse(readFileSync(f.policy,'utf8')).memoryWorkspaces[memoryWorkspaceKey(f.cwd)],false);
  await f.toggle('on',true,f.other);
  await f.toggle('off',false);
  await f.toggle('on');
  assert.equal(resolveMemoryCapability(f,'optional').resolution.status,'disabled');
  const report=await diagnose(f.ports,f.signal);
  const fields=settingsFields(sections.findIndex(s=>s.label==='Agent Memory'),report);
  const field=fields.find(x=>x.id==='connector.memoryWorkspace')!;
  assert.deepEqual(settingsArgs(field,'off'),['config','connector','memory','off','--workspace']);
  assert.equal(fieldValue(field,report).value,'off');
  assert.equal(fieldValue(field,report).source,'global-deny');
  assert.equal(fieldValue(field,report).stored,'on');
  const editor=createSettingsEditor(field,report)!;assert.equal(editor.choices[editor.index],'on');
  await f.toggle('on',false);
  assert.deepEqual(readMemoryConfig(f.cwd,f.agentDir),original);
  await f.toggle('--inherit');
  assert.equal(JSON.parse(readFileSync(f.policy,'utf8')).memoryWorkspaces[memoryWorkspaceKey(f.cwd)],undefined);
  assert.equal(JSON.parse(readFileSync(f.policy,'utf8')).memoryWorkspaces[memoryWorkspaceKey(f.other)],true);
  assert.equal(readFileSync(f.registry,'utf8'),registry);
  assert.equal(readFileSync(f.database,'utf8'),database);
  assert.equal(statSync(f.database).ino,identity);
});
test('workspace deny before even reading corrupt registry; no approval/start on recall, capture, command or probe',async t=>{
  const f=fixture(t);await f.toggle('off');writeFileSync(f.registry,'broken');
  const never=async()=>assert.fail('must not ask or start memory');
  const options={cwd:f.cwd,agentDir:f.agentDir,signal:f.signal,interactive:true,approve:never,connect:never};
  assert.equal(resolveMemoryCapability(f,'optional').resolution.status,'disabled');
  assert.deepEqual(await runMemoryCommand({kind:'status'},options),{status:'disabled'});
  await assert.rejects(runMemoryCommand({kind:'list'},options),/no configurada/);
  assert.deepEqual(await recallForPlanning('fixture',{...options,ask:never}),{status:'disabled'});
  assert.deepEqual(await recallForPlanning('fixture',{...options,ask:never,bootstrap:true}),{status:'disabled'});
  await assert.rejects(captureMemory({type:'decision',title:'Fixture',content:'Synthetic decision'},options));
  assert.equal((await probeCapability(f,{kind:'memory',requirement:'required'},{...options,connectMemory:never})).status,'not-eligible');
  assert.equal(readFileSync(f.registry,'utf8'),'broken');
});
test('policy parser rejects invalid keys/values; rejection and invalid workspace command preserve file',async t=>{
  const f=fixture(t);await f.toggle('off');
  const before=readFileSync(f.policy,'utf8');
  for(const map of [{relative:false},{[memoryWorkspaceKey(f.cwd)]:'false'},[]]){
    assert.throws(()=>parseConnectorPolicy(JSON.stringify({schema:1,memoryWorkspaces:map})));
  }
  const r=await runDeveloperCommand(['config','connector','memory','on','--workspace'],{...f.ports,approve:async()=>false});
  assert.equal(r.exitCode,1);
  await assert.rejects(runDeveloperCommand(['config','connector','sdd','on','--workspace'],f.ports));
  assert.equal(readFileSync(f.policy,'utf8'),before);
});
