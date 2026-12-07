import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,join} from 'node:path';
import {acquireWorkspaceLock} from '../src/reliability/workspace-lock.ts';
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
  for(const action of ['backup','restore','list-backups','update','rollback','migrate-copy','migrate-activate','activate-copy','rollback-data','reattach','uninstall'] as const)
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

test('restore and inventory work when active DB is missing, but never recreate it or rewrite registry',async t=>{
  const f=fixture(t);
  const backup=await maintainYtk('backup',f.ports,f.pin,f.run);
  assert.equal(backup.status,'backed-up');
  rmSync(f.database);
  const list=await maintainYtk('list-backups',f.ports,f.pin,f.run);
  assert.equal(list.status,'listed');assert.equal(list.files?.length,1);
  const restored=await maintainYtk('restore',{...f.ports,ask:async()=>list.files![0]},f.pin,f.run);
  assert.equal(restored.status,'restored-copy');
  assert.equal(readFileSync(restored.destination!,'utf8'),'original');
  assert.equal(existsSync(f.database),false);
  assert.equal(readFileSync(f.registry,'utf8'),f.raw);
  await assert.rejects(maintainYtk('backup',f.ports,f.pin,f.run));
  writeFileSync(join(f.agentDir,'connectors.json'),JSON.stringify({schema:1,memory:false}));
  await assert.rejects(maintainYtk('restore',f.ports,f.pin,f.run));
  assert.equal(f.calls.length,2);
});
test('explicitly approved forward migration uses a backup copy, preserves shared registry and verifies target doctor',async t=>{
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
  const raw=JSON.stringify({workspaces:{[f.cwd]:entry,other}});
  writeFileSync(f.registry,raw);
  const calls:string[]=[];
  let backupPath='',migratedPath='';
  const run=async(command:string,_cwd:string,args:readonly string[])=>{
    calls.push(args[0]);
    const value=(key:string)=>args[args.indexOf(key)+1],source=value('--database');
    if(args[0]==='storage-backup'){
      assert.equal(command,bin('0.1.13'));assert.equal(source,f.database);
      backupPath=value('--to');writeFileSync(backupPath,'original',{flag:'wx',mode:0o600});
      return JSON.stringify({schema:1,operation:'storage-backup',status:'backed-up',projectId:'demo',database:source,destination:backupPath});
    }
    assert.equal(command,bin('0.1.14'));
    if(args[0]==='storage-migrate-copy'){
      assert.equal(source,backupPath);assert.notEqual(source,f.database);
      migratedPath=value('--to');writeFileSync(migratedPath,'migrated',{flag:'wx',mode:0o600});
      return JSON.stringify({schema:1,operation:'storage-migrate-copy',status:'migrated-copy',projectId:'demo',database:source,destination:migratedPath});
    }
    assert.equal(args[0],'storage-doctor');assert.equal(source,migratedPath);
    return JSON.stringify({schema:1,operation:'storage-doctor',status:'ready',projectId:'demo',database:source});
  };
  const ports={...f.ports,ask:async()=>'0.1.14'};
  assert.equal((await maintainYtk('migrate-copy',ports,pins[0],run,pins)).status,'blocked');
  assert.equal(calls.length,0);
  const approved=[pins[0],{...pins[1],migrationFrom:['0.1.13']}];
  const result=await maintainYtk('migrate-copy',ports,pins[0],run,approved);
  assert.deepEqual(calls,['storage-backup','storage-migrate-copy','storage-doctor']);
  assert.equal(result.status,'migrated-copy');assert.equal(result.destination,migratedPath);assert.equal(result.backup,backupPath);
  assert.equal(result.version,'0.1.14');
  assert.equal(readFileSync(f.registry,'utf8'),raw);
  assert.equal(readFileSync(f.database,'utf8'),'original');
  assert.equal(readFileSync(backupPath,'utf8'),'original');
  assert.equal(readFileSync(migratedPath,'utf8'),'migrated');
  await assert.rejects(maintainYtk('migrate-copy',ports,pins[0],async(command,cwd,args)=>{
    if(args[0]==='storage-doctor')return '{}';
    return run(command,cwd,args);
  },approved));
  assert.equal(readFileSync(f.registry,'utf8'),raw);
  assert.equal(readFileSync(f.database,'utf8'),'original');
});

function cutoverFixture(t:{after:(fn:()=>void)=>void;skip:(reason?:string)=>void}){
  const f=fixture(t),target=ytkCatalog().target;
  if(!target){t.skip('unsupported target');return undefined;}
  const pins=['0.1.13','0.1.14'].map(version=>{
    const slot=join(f.agentDir,'components','ytk-memory',version),binary=join(slot,target.binary);
    mkdirSync(slot,{recursive:true,mode:0o700});
    const text='binary-'+version,binarySha256=createHash('sha256').update(text).digest('hex');
    writeFileSync(binary,text,{mode:0o700});
    writeFileSync(join(slot,'installation.json'),JSON.stringify({schema:1,version,platform:target.platform,arch:target.arch,
      binary:target.binary,binarySha256,archiveSha256:'a'.repeat(64),publicKeySha256:'b'.repeat(64)}),{mode:0o600});
    return {...f.pin,version,binarySha256,...(version==='0.1.14'?{migrationFrom:['0.1.13']}:{})};
  });
  const bin=(version:string)=>join(f.agentDir,'components','ytk-memory',version,target.binary);
  const entry={provider:'ytk',command:bin('0.1.13'),database:f.database,project:'demo',standalone:true};
  const raw=JSON.stringify({workspaces:{[f.cwd]:entry}});
  writeFileSync(f.registry,raw);
  const calls:string[]=[];
  const run=async(command:string,_cwd:string,args:readonly string[])=>{
    assert.ok([bin('0.1.13'),bin('0.1.14')].includes(command));calls.push(args[0]);
    const value=(key:string)=>args[args.indexOf(key)+1],source=value('--database'),operation=args[0];
    if(operation==='storage-backup'||operation==='storage-migrate-copy'){
      const destination=value('--to');
      writeFileSync(destination,readFileSync(source),{flag:'wx',mode:0o600});
      return JSON.stringify({schema:1,operation,status:operation==='storage-backup'?'backed-up':'migrated-copy',projectId:'demo',database:source,destination});
    }
    assert.equal(operation,'storage-doctor');
    return JSON.stringify({schema:1,operation,status:'ready',projectId:'demo',database:source});
  };
  const ask=(...answers:string[])=>async()=>answers.shift()??assert.fail('unexpected question');
  return {...f,pins,bin,entry,raw,run,calls,ask};
}
test('fresh migration activates a new file, keeps source and records intent; historical rollback preserves later writes',async t=>{
  const f=cutoverFixture(t);if(!f)return;
  writeFileSync(f.database,'latest before cutover');
  const migrated=await maintainYtk('migrate-activate',{...f.ports,ask:f.ask('0.1.14')},f.pins[0],f.run,f.pins);
  assert.equal(migrated.status,'activated');assert.ok(migrated.destination&&migrated.backup&&migrated.receipt);
  const newDb=migrated.destination;
  assert.equal(readFileSync(f.database,'utf8'),'latest before cutover');
  assert.equal(readFileSync(newDb,'utf8'),'latest before cutover');
  assert.equal(readFileSync(migrated.backup,'utf8'),'latest before cutover');
  assert.deepEqual(JSON.parse(readFileSync(f.registry,'utf8')).workspaces[f.cwd],{...f.entry,command:f.bin('0.1.14'),database:newDb});
  const intent=JSON.parse(readFileSync(migrated.receipt,'utf8'));
  assert.deepEqual(intent.before,f.entry);assert.equal(intent.after.database,newDb);
  writeFileSync(newDb,'new writes after activation');
  const rolled=await maintainYtk('rollback-data',{...f.ports,ask:f.ask(basename(migrated.backup),'0.1.13')},f.pins[1],f.run,f.pins);
  assert.equal(rolled.status,'data-rolled-back');assert.ok(rolled.destination&&rolled.backup);
  assert.notEqual(rolled.destination,f.database);assert.notEqual(rolled.destination,newDb);
  assert.equal(readFileSync(rolled.destination,'utf8'),'latest before cutover');
  assert.equal(readFileSync(newDb,'utf8'),'new writes after activation');
  assert.equal(readFileSync(rolled.backup,'utf8'),'new writes after activation');
  assert.equal(JSON.parse(readFileSync(f.registry,'utf8')).workspaces[f.cwd].database,rolled.destination);
});
test('fresh cutover blocks changed bytes, WAL sidecars and shared registered databases',async t=>{
  const f=cutoverFixture(t);if(!f)return;
  const ports={...f.ports,ask:f.ask('0.1.14')};
  await assert.rejects(maintainYtk('migrate-activate',ports,f.pins[0],async(command,cwd,args)=>{
    const result=await f.run(command,cwd,args);
    if(args[0]==='storage-migrate-copy')writeFileSync(f.database,'concurrent writer');
    return result;
  },f.pins),/original cambió/);
  assert.equal(readFileSync(f.registry,'utf8'),f.raw);
  writeFileSync(f.database+'-wal','sidecar');
  await assert.rejects(maintainYtk('migrate-activate',{...f.ports,ask:f.ask('0.1.14')},f.pins[0],f.run,f.pins));
  rmSync(f.database+'-wal');
  const shared=JSON.stringify({workspaces:{[f.cwd]:f.entry,other:{...f.entry,project:'other'}}});
  writeFileSync(f.registry,shared);
  await assert.rejects(maintainYtk('migrate-activate',{...f.ports,ask:f.ask('0.1.14')},f.pins[0],f.run,f.pins),/compartida/);
  assert.equal(readFileSync(f.registry,'utf8'),shared);
});
test('historical restore activation with missing current database is explicit and does not recreate it',async t=>{
  const f=cutoverFixture(t);if(!f)return;
  const backup=await maintainYtk('backup',f.ports,f.pins[0],f.run,f.pins);
  assert.ok(backup.destination);
  rmSync(f.database);
  const restored=await maintainYtk('restore',{...f.ports,ask:f.ask(basename(backup.destination))},f.pins[0],f.run,f.pins);
  assert.ok(restored.destination);
  const answers=[basename(restored.destination),'0.1.13'];
  const reject=await maintainYtk('activate-copy',{...f.ports,ask:f.ask(...answers),approve:async(message)=>!message.startsWith('ACTIVAR COPIA HISTÓRICA')},f.pins[0],f.run,f.pins);
  assert.equal(reject.status,'rejected');assert.equal(readFileSync(f.registry,'utf8'),f.raw);
  const activated=await maintainYtk('activate-copy',{...f.ports,ask:f.ask(...answers)},f.pins[0],f.run,f.pins);
  assert.equal(activated.status,'activated');assert.ok(activated.destination);assert.equal(activated.backup,undefined);
  assert.equal(readFileSync(activated.destination,'utf8'),'original');
  assert.equal(readFileSync(restored.destination,'utf8'),'original');
  assert.equal(existsSync(f.database),false);
  assert.equal(JSON.parse(readFileSync(f.registry,'utf8')).workspaces[f.cwd].database,activated.destination);
});
test('detach works while suspended without trusted binaries; preserves other registrations, policy, DB and intent',async t=>{
  const f=fixture(t);
  const other={provider:'ytk',command:f.command,database:f.database,project:'other'};
  const raw=JSON.stringify({workspaces:{...JSON.parse(f.raw).workspaces,other}});
  writeFileSync(f.registry,raw);
  const policy=join(f.agentDir,'connectors.json'),denied=JSON.stringify({schema:1,memory:false});
  writeFileSync(policy,denied,{mode:0o600});
  const lock=acquireWorkspaceLock(f.cwd,f.agentDir);
  try{await assert.rejects(maintainYtk('detach',f.ports,undefined,f.run));}finally{lock.release();}
  assert.equal((await maintainYtk('detach',{...f.ports,approve:async()=>false},undefined,f.run)).status,'rejected');
  assert.equal(readFileSync(f.registry,'utf8'),raw);
  const detached=await maintainYtk('detach',f.ports,undefined,f.run);
  assert.equal(detached.status,'detached');assert.ok(detached.receipt);
  assert.deepEqual(JSON.parse(readFileSync(f.registry,'utf8')).workspaces,{other});
  assert.deepEqual(JSON.parse(readFileSync(detached.receipt,'utf8')).before,JSON.parse(f.raw).workspaces[f.cwd]);
  assert.equal(readFileSync(policy,'utf8'),denied);
  assert.equal(readFileSync(f.database,'utf8'),'original');assert.equal(readFileSync(f.command,'utf8'),'binary');assert.equal(f.calls.length,0);
});

test('reattach uses an exact detached workspace intent and validates pin/doctor, never overwrites current registration',async t=>{
  const f=cutoverFixture(t);if(!f)return;
  const detached=await maintainYtk('detach',f.ports,undefined,f.run);
  assert.ok(detached.receipt);
  const ports={...f.ports,ask:f.ask(basename(detached.receipt))};
  const attached=await maintainYtk('reattach',ports,f.pins[0],f.run,f.pins);
  assert.equal(attached.status,'reattached');assert.deepEqual(f.calls,['storage-doctor']);
  assert.deepEqual(JSON.parse(readFileSync(f.registry,'utf8')).workspaces,{[f.cwd]:f.entry});
  assert.equal((await maintainYtk('reattach',f.ports,f.pins[0],f.run,f.pins)).status,'blocked');
  const other=join(f.root,'other');mkdirSync(other);
  assert.equal((await maintainYtk('reattach',{...f.ports,cwd:other},f.pins[0],f.run,f.pins)).status,'blocked');
});
