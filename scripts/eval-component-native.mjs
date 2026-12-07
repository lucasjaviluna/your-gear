// Installed-package integration against actual Go producer and SQLite/MCP.
// Uses throwaway fixture signing keys in memory only. No production trust,
// publish, model login, user data, or external host configuration.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash,generateKeyPairSync} from 'node:crypto';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const [moduleArg,helperArg]=process.argv.slice(2);
assert.ok(moduleArg&&helperArg,'Pass exact YTK module and built release helper');
const moduleDir=realpathSync(moduleArg),helper=realpathSync(helperArg);
const npmCli=process.env.npm_execpath;
assert.ok(npmCli,'Run using npm run test:component-native');
const created=mkdtempSync(join(tmpdir(),'gear-component-native-'));
const temp=process.platform==='win32'?realpathSync.native(created).replace(/^[a-z]:/,drive=>drive.toUpperCase()):realpathSync(created);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const phases=[];
let phase='setup';
function mark(name){phase=name;phases.push(name);console.log('PASS '+name);}
function exec(command,args,cwd,extraEnv={},expected=0){
  const result=spawnSync(command,args,{cwd,encoding:'utf8',timeout:360000,maxBuffer:4*1024*1024,
    env:{...process.env,NO_COLOR:'1',YOUR_GEAR_TELEMETRY_STORAGE:'0',...extraEnv},windowsHide:true});
  // Never dump stdout/stderr from a process supplied the signing key.
  if(result.error||result.status!==expected)throw new Error('Subprocess failed during '+phase+' (status '+result.status+', '+(result.error?.code??'exit')+')');
  return result.stdout;
}
const npm=(args,cwd)=>exec(process.execPath,[npmCli,...args],cwd);
let provider;
try{
  const app=join(temp,'installed'),cwd=join(temp,'workspace with spaces'),agentDir=join(temp,'agent'),assets=join(temp,'assets');
  for(const dir of [app,cwd,agentDir,assets])mkdirSync(dir,{mode:0o700});
  phase='pack-and-install';
  const packed=JSON.parse(npm(['pack','--json','--ignore-scripts','--pack-destination',temp],root));
  assert.equal(packed.length,1);
  writeFileSync(join(app,'package.json'),'{"name":"gear-component-pilot","private":true}');
  npm(['install','--prefer-offline','--ignore-scripts','--omit=dev','--no-audit','--no-fund','--no-package-lock',resolve(temp,packed[0].filename)],app);
  const installed=join(app,'node_modules','your-gear'),dist=join(installed,'dist');
  const manifest=JSON.parse(readFileSync(join(installed,'package.json'),'utf8'));
  assert.equal(exec(process.execPath,[join(dist,'cli.js'),'--version'],cwd).trim(),manifest.version);
  const load=path=>import(pathToFileURL(join(dist,path)).href);
  const {ytkCatalog}=await load('components/catalog.js');
  const {installYtk,approvedYtkRelease}=await load('components/install.js');
  const {maintainYtk}=await load('components/lifecycle.js');
  const {registerYtk}=await load('components/memory-registration.js');
  const {approvedStorageReleases,runNativeStorage}=await load('components/storage-native.js');
  const {canonicalStorageParent}=await load('components/storage-path.js');
  const {extractYtkBinary}=await load('components/release-archive.js');
  const {readMemoryConfig}=await load('memory/config.js');
  const {memoryWorkspaceKey}=await load('connectors/policy.js');
  const {connectYtk}=await load('memory/ytk.js');
  assert.deepEqual(approvedStorageReleases(),[]);
  assert.equal(approvedYtkRelease(),undefined);
  const target=ytkCatalog().target;
  assert.ok(target,'CI runner must match a supported native target');
  const ask=(...answers)=>async()=>{assert.ok(answers.length,'Unexpected interactive question');return answers.shift();};
  const ports={cwd,agentDir,signal:new AbortController().signal,interactive:true,approve:async()=>true,ask:ask()};
  const deny={...ports,approve:async()=>assert.fail('Unexpected approval before production trust')};
  assert.equal((await installYtk(deny)).status,'blocked');
  assert.equal((await maintainYtk('backup',deny)).status,'blocked');
  mark('installed-package-production-trust-deny');

  // Two labels for the SAME reviewed Go source. This checks transitions and
  // signatures, not a real historical schema upgrade or release approval.
  phase='native-release-fixtures';
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const pub=publicKey.export({type:'spki',format:'der'}).subarray(-32);
  const seed=privateKey.export({type:'pkcs8',format:'der'}).subarray(-32);
  const key=Buffer.concat([seed,pub]).toString('hex');
  const trust={publicKeySha256:hash(pub)},versions=['0.0.901','0.0.902'],pins=[],approvals=new Map(),bundles=new Map();
  for(const version of versions){
    const catalog=ytkCatalog(process.platform,process.arch,version),asset=catalog.target.asset;
    exec(helper,['release','package','--module-dir',moduleDir,'--output',assets,'--version',version,'--goos',process.platform==='win32'?'windows':process.platform,'--goarch',process.arch==='x64'?'amd64':process.arch,'--json'],moduleDir,{YTK_MEMORY_SIGNING_PRIVATE_KEY:key});
    const archive=readFileSync(join(assets,asset));
    const binarySha256=hash(extractYtkBinary(archive,process.platform,process.arch));
    const pin={version,platform:process.platform,arch:process.arch,binarySha256,...(version===versions[1]?{migrationFrom:[versions[0]]}:{})};
    pins.push(pin);approvals.set(version,{version,trust,binarySha256});
    for(const suffix of ['','.manifest.json','.sig','.pub','.sha256'])bundles.set(asset+suffix,readFileSync(join(assets,asset+suffix)));
  }
  // HTTPS transport replaced only by fixture bytes, same verification,
  // extraction and installation logic as production. No network to releases.
  const hop=async url=>{
    assert.equal(url.hostname,'github.com');
    const body=bundles.get(url.pathname.split('/').at(-1));
    assert.ok(body,'Unexpected fixture asset');return {kind:'body',body};
  };
  const releaseFor=version=>approvals.get(version);
  const installer=(p,approval)=>installYtk(p,approval,hop);
  const run=(action,questions=[],approve=ports.approve)=>maintainYtk(action,{...ports,ask:ask(...questions),approve},pins[0],undefined,pins,releaseFor,installer);
  const first=releaseFor(versions[0]);
  await assert.rejects(installYtk(ports,{...first,trust:{publicKeySha256:'0'.repeat(64)}},hop));
  assert.equal(existsSync(join(agentDir,'components','ytk-memory',versions[0])),false);
  const installedFirst=await installer(ports,first);
  assert.equal(installedFirst.status,'installed');
  assert.equal((await installer(ports,first)).status,'blocked');
  mark('native-signed-package-install-and-no-overwrite');

  phase='native-registration';
  const database=join(agentDir,'memory.sqlite'),project='gear-native-pilot',area='integration';
  assert.equal(canonicalStorageParent(agentDir),agentDir);
  // Deliberately give Windows a lower-case drive letter. Gear must normalize
  // BEFORE approval and the native report must still match byte for byte.
  const suppliedDatabase=process.platform==='win32'?database.replace(/^[A-Z]:/,drive=>drive.toLowerCase()):database;
  const registration=await registerYtk({...ports,ask:ask('create','',project,suppliedDatabase,area)},pins[0],async(command,work,args,signal)=>{
    const raw=await runNativeStorage(command,work,args,signal);
    const report=JSON.parse(raw),approved=args[args.indexOf('--database')+1];
    assert.equal(report.database,approved,'Native storage report must return the exact approved database path (isolated fixture)');
    return raw;
  });
  assert.equal(registration.status,'registered');
  let config=readMemoryConfig(cwd,agentDir);
  assert.ok(config?.standalone);assert.equal(config.database,database);
  const registry=join(agentDir,'memory.json');
  const initialRegistry=readFileSync(registry,'utf8');
  async function open(pin,allowWrites=false){const config=readMemoryConfig(cwd,agentDir);assert.ok(config);provider=await connectYtk(config,undefined,allowWrites,pin);}
  async function close(){await provider.close();provider=undefined;}
  await assert.rejects(connectYtk(config,undefined,false)); // no production pin
  await assert.rejects(connectYtk(config,undefined,false,{...pins[0],binarySha256:'0'.repeat(64)}));
  await open(pins[0],true);
  const session=await provider.start();
  const firstId=await provider.save(session.id,{type:'decision',title:'Synthetic retry policy',content:'fixture checkpoint one',subjectKey:'fixture/retry'});
  await provider.finish(session.id);
  await close();
  mark('native-standalone-mcp-session-write');
  phase='native-isolation';
  provider=await connectYtk({...config,project:'different-fixture-project'},undefined,false,pins[0]);
  assert.equal((await provider.list()).length,0);
  await assert.rejects(provider.get(firstId));
  await close();
  mark('native-project-isolation');

  phase='suspend-reactivate';
  const policy=join(agentDir,'connectors.json'),workspaceKey=memoryWorkspaceKey(cwd);
  writeFileSync(policy,JSON.stringify({schema:1,memoryWorkspaces:{[workspaceKey]:false}}),{mode:0o600});
  assert.equal(readMemoryConfig(cwd,agentDir),undefined);
  await assert.rejects(run('backup'));
  assert.equal(readFileSync(registry,'utf8'),initialRegistry);
  writeFileSync(policy,JSON.stringify({schema:1,memoryWorkspaces:{[workspaceKey]:true}}),{mode:0o600});
  await open(pins[0]);assert.equal((await provider.get(firstId)).content,'fixture checkpoint one');await close();
  mark('suspend-reactivate-preserves-scope-and-data');

  phase='native-backup-restore';
  const backup=await run('backup');
  assert.equal(backup.status,'backed-up');
  const restored=await run('restore',[basename(backup.destination)]);
  assert.equal(restored.status,'restored-copy');
  assert.equal(readFileSync(registry,'utf8'),initialRegistry);
  mark('native-backup-and-restore-to-new-file');

  phase='native-version-transition';
  const updated=await run('update',[versions[1]]);
  assert.equal(updated.status,'updated');
  assert.equal(readMemoryConfig(cwd,agentDir).database,database);
  await open(pins[1]);assert.equal((await provider.get(firstId)).id,firstId);await close();
  const rollback=await run('rollback',[versions[0]]);
  assert.equal(rollback.status,'rolled-back');
  assert.equal(readMemoryConfig(cwd,agentDir).database,database);
  mark('native-update-and-version-rollback');

  phase='native-migration-copy';
  const migrated=await run('migrate-copy',[versions[1]]);
  assert.equal(migrated.status,'migrated-copy');
  assert.equal(readMemoryConfig(cwd,agentDir).database,database);
  provider=await connectYtk({...readMemoryConfig(cwd,agentDir),command:join(agentDir,'components','ytk-memory',versions[1],target.binary),database:migrated.destination},undefined,false,pins[1]);
  assert.equal((await provider.get(firstId)).content,'fixture checkpoint one');await close();
  mark('native-migration-copy-no-live-rebind');

  // A live WAL database may be ineligible for cutover even after close.
  // Do not remove SQLite sidecars. Use a verified rollback-journal snapshot
  // as a separate disposable workspace for the cutover evidence.
  phase='native-cutover';
  const cutoverCwd=join(temp,'cutover workspace');mkdirSync(cutoverCwd);
  const cutoverPorts={...ports,cwd:cutoverCwd,ask:ask('reuse','',project,restored.destination,area)};
  assert.equal((await registerYtk(cutoverPorts,pins[0])).status,'registered');
  const cut=(action,questions=[])=>maintainYtk(action,{...cutoverPorts,ask:ask(...questions)},pins[0],undefined,pins,releaseFor,installer);
  const cutover=await cut('migrate-activate',[versions[1]]);
  assert.equal(cutover.status,'activated');
  assert.equal(readMemoryConfig(cutoverCwd,agentDir).database,cutover.destination);
  const rolled=await cut('rollback-data',[basename(cutover.backup),versions[0]]);
  assert.equal(rolled.status,'data-rolled-back');
  assert.ok(existsSync(cutover.destination)&&existsSync(rolled.backup)&&existsSync(restored.destination));
  mark('native-fresh-migration-activation-and-data-rollback');

  phase='native-detach-reattach-retire';
  const detached=await cut('detach');assert.equal(detached.status,'detached');
  assert.equal(readMemoryConfig(cutoverCwd,agentDir),undefined);
  const attached=await cut('reattach',[basename(detached.receipt)]);assert.equal(attached.status,'reattached');
  assert.equal(readMemoryConfig(cutoverCwd,agentDir).database,rolled.destination);
  await assert.rejects(cut('uninstall',[versions[0]]));
  assert.equal((await cut('uninstall',[versions[1]])).status,'retired');
  assert.ok(existsSync(database)&&existsSync(rolled.destination));
  mark('native-detach-reattach-and-protected-retirement');
  console.log(JSON.stringify({schema:1,evidence:'installed-native-fixture',platform:process.platform,arch:process.arch,phases,productionAcceptance:false}));
}catch(error){
  console.error('FAIL '+phase+': '+(error instanceof Error?error.message:'unknown error'));
  process.exitCode=1;
}finally{
  try{await provider?.close();}finally{rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
}
