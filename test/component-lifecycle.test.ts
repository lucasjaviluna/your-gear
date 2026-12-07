import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {assertUnreferencedSlot,maintainYtk} from '../src/components/lifecycle.ts';
import {ytkCatalog} from '../src/components/catalog.ts';

function fixture(t:{after:(fn:()=>void)=>void}){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'gear-maintenance-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const agentDir=join(root,'user'),cwd=join(root,'repo'),database=join(root,'memory.sqlite'),command=join(root,'ytk-memory');
  mkdirSync(agentDir,{mode:0o700});mkdirSync(cwd);
  writeFileSync(database,'original',{mode:0o600});
  writeFileSync(command,'binary',{mode:0o700});
  const registry=join(agentDir,'memory.json'),raw=JSON.stringify({workspaces:{[cwd]:{provider:'ytk',command,database,project:'demo',standalone:true}}});
  writeFileSync(registry,raw,{mode:0o600});
  const pin={version:'0.1.13',platform:process.platform,arch:process.arch,binarySha256:createHash('sha256').update('binary').digest('hex')};
  const ports={cwd,agentDir,signal:new AbortController().signal,interactive:true,approve:async()=>true,ask:async()=>''};
  const calls:string[][]=[];
  const run=async(bin:string,work:string,args:readonly string[])=>{
    assert.equal(bin,command);assert.equal(work,cwd);calls.push([...args]);
    const value=(key:string)=>args[args.indexOf(key)+1];
    assert.equal(args[0],'storage-backup');
    const source=value('--database'),destination=value('--to');
    writeFileSync(destination,readFileSync(source),{flag:'wx',mode:0o600});
    return JSON.stringify({schema:1,operation:'storage-backup',status:'backed-up',projectId:'demo',database:source,destination});
  };
  return {root,agentDir,cwd,database,command,registry,raw,pin,ports,run,calls};
}
test('production maintenance blocks before approval and native operations without compatible release',async t=>{
  const f=fixture(t);
  const ports={...f.ports,approve:async()=>assert.fail('unexpected approval'),ask:async()=>assert.fail('unexpected prompt')};
  for(const action of ['backup','restore','list-backups','update','rollback','uninstall'] as const)
    assert.equal((await maintainYtk(action,ports,undefined,f.run)).status,'blocked');
  assert.equal((await maintainYtk('check-updates',ports)).status,'checked');
  assert.equal(f.calls.length,0);
  assert.equal(existsSync(join(f.agentDir,'ytk-backups')),false);
});
test('approved backup, list and restore create new files and preserve registry and live DB',async t=>{
  const f=fixture(t);
  const backup=await maintainYtk('backup',f.ports,f.pin,f.run);
  assert.equal(backup.status,'backed-up');
  assert.ok(backup.destination);
  const list=await maintainYtk('list-backups',f.ports,f.pin,f.run);
  assert.equal(list.status,'listed');assert.equal(list.files?.length,1);
  const restored=await maintainYtk('restore',{...f.ports,ask:async()=>list.files![0]},f.pin,f.run);
  assert.equal(restored.status,'restored-copy');
  assert.notEqual(restored.destination,backup.destination);
  assert.equal(readFileSync(restored.destination!,'utf8'),'original');
  assert.equal(readFileSync(f.database,'utf8'),'original');
  assert.equal(readFileSync(f.registry,'utf8'),f.raw);
  assert.equal(f.calls.length,2);
});
test('reject, policy deny and registry change prevent snapshots',async t=>{
  const f=fixture(t);
  assert.equal((await maintainYtk('backup',{...f.ports,approve:async()=>false},f.pin,f.run)).status,'rejected');
  await assert.rejects(maintainYtk('backup',{...f.ports,approve:async()=>{
    writeFileSync(f.registry,f.raw+' ');return true;
  }},f.pin,f.run));
  writeFileSync(join(f.agentDir,'connectors.json'),JSON.stringify({schema:1,memory:false}));
  await assert.rejects(maintainYtk('backup',f.ports,f.pin,f.run));
  assert.equal(f.calls.length,0);
  assert.equal(existsSync(join(f.agentDir,'ytk-backups')),false);
});
test('retire moves only a verified managed slot, and protects all registry references',async t=>{
  const f=fixture(t),target=ytkCatalog().target;
  if(!target){t.skip('unsupported target');return;}
  const slot=join(f.agentDir,'components','ytk-memory','0.1.13');
  mkdirSync(slot,{recursive:true,mode:0o700});
  const binary=join(slot,target.binary);
  writeFileSync(binary,'binary',{mode:0o700});
  writeFileSync(join(slot,'installation.json'),JSON.stringify({schema:1,version:'0.1.13',platform:target.platform,arch:target.arch,
    binary:target.binary,binarySha256:f.pin.binarySha256,archiveSha256:'a'.repeat(64),publicKeySha256:'b'.repeat(64)}),{mode:0o600});
  writeFileSync(f.registry,JSON.stringify({workspaces:{[f.cwd]:{provider:'ytk',command:binary,database:f.database,project:'demo'}}}));
  writeFileSync(join(f.agentDir,'connectors.json'),JSON.stringify({schema:1,memory:false}));
  assert.throws(()=>assertUnreferencedSlot(f.agentDir,slot));
  await assert.rejects(maintainYtk('uninstall',f.ports,f.pin,f.run));
  assert.equal(existsSync(binary),true);
  writeFileSync(f.registry,f.raw);
  assert.equal((await maintainYtk('uninstall',{...f.ports,approve:async()=>false},f.pin,f.run)).status,'rejected');
  const retired=await maintainYtk('uninstall',f.ports,f.pin,f.run);
  assert.equal(retired.status,'retired');assert.equal(existsSync(slot),false);
  assert.equal(readFileSync(join(retired.destination!,target.binary),'utf8'),'binary');
  assert.equal(readFileSync(f.database,'utf8'),'original');assert.equal(readFileSync(f.registry,'utf8'),f.raw);
  assert.equal(readFileSync(f.command,'utf8'),'binary');
});

test('approved managed version transition uses backup, two doctors and registry-only switch; rollback preserves the same DB',async t=>{
  const f=fixture(t),target=ytkCatalog().target;
  if(!target){t.skip('unsupported target');return;}
  const pins=['0.1.13','0.1.14'].map(version=>{
    const slot=join(f.agentDir,'components','ytk-memory',version),binary=join(slot,target.binary);
    mkdirSync(slot,{recursive:true,mode:0o700});
    const text='binary-'+version,binarySha256=createHash('sha256').update(text).digest('hex');
    writeFileSync(binary,text,{mode:0o700});
    writeFileSync(join(slot,'installation.json'),JSON.stringify({schema:1,version,platform:target.platform,arch:target.arch,
      binary:target.binary,binarySha256,archiveSha256:'a'.repeat(64),publicKeySha256:'b'.repeat(64)}),{mode:0o600});
    return {...f.pin,version,binarySha256};
  });
  const bin=(version:string)=>join(f.agentDir,'components','ytk-memory',version,target.binary);
  const entry={provider:'ytk',command:bin('0.1.13'),database:f.database,project:'demo',standalone:true};
  const other={provider:'ytk',command:f.command,database:f.database,project:'other'};
  writeFileSync(f.registry,JSON.stringify({workspaces:{[f.cwd]:entry,other}}));
  const calls:string[]=[];
  const run=async(command:string,_cwd:string,args:readonly string[])=>{
    calls.push(args[0]+':'+command);
    const value=(key:string)=>args[args.indexOf(key)+1];
    if(args[0]==='storage-backup'){
      const destination=value('--to');writeFileSync(destination,'original',{flag:'wx',mode:0o600});
      return JSON.stringify({schema:1,operation:'storage-backup',status:'backed-up',projectId:'demo',database:f.database,destination});
    }
    assert.equal(args[0],'storage-doctor');
    return JSON.stringify({schema:1,operation:'storage-doctor',status:'ready',projectId:'demo',database:f.database});
  };
  const updated=await maintainYtk('update',{...f.ports,ask:async()=>'0.1.14'},pins[0],run,pins);
  assert.equal(updated.status,'updated');assert.equal(updated.version,'0.1.14');assert.ok(updated.backup);
  assert.deepEqual(calls,['storage-backup:'+bin('0.1.13'),'storage-doctor:'+bin('0.1.13'),'storage-doctor:'+bin('0.1.14')]);
  assert.deepEqual(JSON.parse(readFileSync(f.registry,'utf8')).workspaces,{[f.cwd]:{...entry,command:bin('0.1.14')},other});
  assert.equal(readFileSync(f.database,'utf8'),'original');
  const rolled=await maintainYtk('rollback',{...f.ports,ask:async()=>'0.1.13'},pins[1],run,pins);
  assert.equal(rolled.status,'rolled-back');
  assert.deepEqual(JSON.parse(readFileSync(f.registry,'utf8')).workspaces,{[f.cwd]:entry,other});
  const before=readFileSync(f.registry,'utf8');
  await assert.rejects(maintainYtk('update',{...f.ports,ask:async()=>'0.1.14'},pins[0],async(command,cwd,args)=>{
    if(args[0]==='storage-doctor'&&command===bin('0.1.14'))return '{}';
    return run(command,cwd,args);
  },pins));
  assert.equal(readFileSync(f.registry,'utf8'),before);
  assert.equal(readFileSync(f.database,'utf8'),'original');
  assert.equal(existsSync(bin('0.1.13')),true);assert.equal(existsSync(bin('0.1.14')),true);
});
