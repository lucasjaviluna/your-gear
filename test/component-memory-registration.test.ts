import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {registerYtk,probeRegisteredYtk} from '../src/components/memory-registration.ts';
import {assertTrustedStorageBinary,approvedStorageRelease} from '../src/components/storage-native.ts';
import {canonicalStorageParent} from '../src/components/storage-path.ts';
import {readMemoryConfig} from '../src/memory/config.ts';
import {ytkArgs} from '../src/memory/ytk.ts';

function fixture(t:{after:(fn:()=>void)=>void},intent:'create'|'reuse'='create'){
  const root=canonicalStorageParent(mkdtempSync(join(tmpdir(),'gear-register-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const agentDir=join(root,'user'),cwd=join(root,'repo');
  mkdirSync(agentDir,{mode:0o700});mkdirSync(cwd);
  const command=join(root,process.platform==='win32'?'ytk-memory.exe':'ytk-memory'),binary=Buffer.from('synthetic approved binary, never executed');
  writeFileSync(command,binary,{mode:0o700});
  const database=join(root,'memory.sqlite'),registry=join(agentDir,'memory.json');
  if(intent==='reuse')writeFileSync(database,'existing fixture',{mode:0o600});
  const pin={version:'0.1.14',platform:process.platform,arch:process.arch,binarySha256:createHash('sha256').update(binary).digest('hex')};
  const other=join(root,'other'),otherEntry={provider:'ytk',command,project:'other',database:join(root,'other.sqlite')};
  writeFileSync(registry,JSON.stringify({workspaces:{[other]:otherEntry}}),{mode:0o600});
  const suppliedDatabase=process.platform==='win32'?database.replace(/^[A-Z]:/,drive=>drive.toLowerCase()):database;
  const answers=[intent,command,'demo',suppliedDatabase,'engineering'],calls:string[][]=[],approvals:string[]=[];
  const ports={cwd,agentDir,interactive:true,signal:new AbortController().signal,
    ask:async()=>answers.shift()??assert.fail('unexpected prompt'),
    approve:async(text:string)=>{approvals.push(text);return true;}};
  const run=async(bin:string,work:string,args:readonly string[])=>{
    assert.equal(bin,command);assert.equal(work,cwd);assert.equal(args[args.indexOf('--database')+1],database);calls.push([...args]);
    const operation=args[0],status=operation==='storage-doctor'?'ready':args.includes('--dry-run')?intent:intent==='create'?'created':'reused';
    if(status==='created')writeFileSync(database,'new fixture',{flag:'wx',mode:0o600});
    return JSON.stringify({schema:1,operation,status,projectId:'demo',database,area:'engineering'});
  };
  return {agentDir,cwd,command,database,registry,other,otherEntry,pin,ports,run,calls,approvals};
}
test('production registration and probe fail closed without release or prompts',async t=>{
  const f=fixture(t);
  const ports={...f.ports,ask:async()=>assert.fail('no prompt'),approve:async()=>assert.fail('no approval')};
  const before=readFileSync(f.registry,'utf8');
  assert.equal(approvedStorageRelease(),undefined);
  assert.equal((await registerYtk(ports,undefined,f.run)).status,'blocked');
  assert.equal((await probeRegisteredYtk(ports)).status,'blocked');
  assert.equal(f.calls.length,0);assert.equal(existsSync(f.database),false);
  assert.equal(readFileSync(f.registry,'utf8'),before);
});
test('new or reused scope is registered only after native readiness and third approval; other entries unchanged',async t=>{
  for(const intent of ['create','reuse'] as const){
    const f=fixture(t,intent);
    const r=await registerYtk(f.ports,f.pin,f.run);
    assert.equal(r.status,'registered');assert.equal(f.approvals.length,3);
    assert.deepEqual(f.calls.map(a=>a[0]),['init','init','storage-doctor']);
    assert.ok(f.calls[1].includes(intent));
    const expected={provider:'ytk',command:f.command,project:'demo',database:f.database,area:'engineering',standalone:true};
    assert.deepEqual(JSON.parse(readFileSync(f.registry,'utf8')).workspaces,{[f.other]:f.otherEntry,[f.cwd]:expected});
    const config=readMemoryConfig(f.cwd,f.agentDir)!;
    assert.equal(config.standalone,true);
    assert.deepEqual(ytkArgs(config),['mcp','--standalone','--project','demo','--database',f.database,'--area','engineering']);
    assert.equal(readFileSync(f.database,'utf8'),intent==='create'?'new fixture':'existing fixture');
    assert.equal(existsSync(join(f.agentDir,'.memory-registry-lock')),false);
  }
});
test('existing registration retains exact scope, including missing DB failure instead of recreation',async t=>{
  const f=fixture(t,'reuse');
  const r=await registerYtk(f.ports,f.pin,f.run);assert.equal(r.status,'registered');
  const raw=readFileSync(f.registry,'utf8'),before=statSync(f.database);
  const result=await registerYtk({...f.ports,ask:async()=>assert.fail('preserve registered scope')},f.pin,f.run);
  assert.equal(result.status,'registered');assert.equal(readFileSync(f.registry,'utf8'),raw);
  assert.equal(statSync(f.database).ino,before.ino);
  rmSync(f.database);
  await assert.rejects(registerYtk({...f.ports,ask:async()=>assert.fail('no recreate')},f.pin,f.run));
  assert.equal(existsSync(f.database),false);assert.equal(readFileSync(f.registry,'utf8'),raw);
});
test('policy denial, binary tampering, reject registry and concurrent change do not write registry',async t=>{
  const disabled=fixture(t);
  writeFileSync(join(disabled.agentDir,'connectors.json'),JSON.stringify({schema:1,memory:false}),{mode:0o600});
  await assert.rejects(registerYtk({...disabled.ports,ask:async()=>assert.fail('policy deny')},disabled.pin,disabled.run));
  assert.equal(disabled.calls.length,0);
  const tampered=fixture(t);writeFileSync(tampered.command,'changed');
  assert.throws(()=>assertTrustedStorageBinary(tampered.command,tampered.pin));
  await assert.rejects(registerYtk(tampered.ports,tampered.pin,tampered.run));
  assert.equal(tampered.calls.length,0);
  const rejected=fixture(t),raw=readFileSync(rejected.registry,'utf8');let approvals=0;
  const result=await registerYtk({...rejected.ports,approve:async()=>++approvals!==3},rejected.pin,rejected.run);
  assert.equal(result.status,'rejected');assert.equal(existsSync(rejected.database),true);
  assert.equal(readFileSync(rejected.registry,'utf8'),raw);
  const changed=fixture(t,'reuse');let i=0;
  await assert.rejects(registerYtk({...changed.ports,approve:async()=>{
    if(++i===3)writeFileSync(changed.registry,JSON.stringify({workspaces:{external:changed.otherEntry}}));
    return true;
  }},changed.pin,changed.run));
  assert.ok(JSON.parse(readFileSync(changed.registry,'utf8')).workspaces.external);
});
