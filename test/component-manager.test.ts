import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chmodSync,existsSync,mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ytkCatalog} from '../src/components/catalog.ts';
import {inspectYtkComponent} from '../src/components/manager.ts';

function fixture(t:{after:(fn:()=>void)=>void}){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'gear-component-')));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'workspace'),agentDir=join(root,'user');
  mkdirSync(cwd);
  const location={cwd,agentDir,platform:'linux',arch:'x64'};
  const dir=join(agentDir,'components','ytk-memory','0.1.13');
  const binary=join(dir,'ytk-memory'),database=join(root,'database.sqlite');
  const register=(command:string)=>{mkdirSync(agentDir,{recursive:true});writeFileSync(database,'fixture');
    writeFileSync(join(agentDir,'memory.json'),JSON.stringify({workspaces:{[cwd]:{provider:'ytk',command,database,project:'PRIVATE_PROJECT'}}}));};
  const managed=()=>{mkdirSync(dir,{recursive:true});writeFileSync(binary,'not an executable program',{mode:0o700});chmodSync(binary,0o700);};
  return {root,location,agentDir,dir,binary,register,managed};
}

test('published catalog is pinned to exact platform assets and never authorizes installation',()=>{
  for(const [platform,arch,asset] of [
    ['linux','x64','ytk-memory_0.1.13_linux_amd64.tar.gz'],
    ['win32','x64','ytk-memory_0.1.13_windows_amd64.zip'],
    ['darwin','arm64','ytk-memory_0.1.13_darwin_arm64.tar.gz'],
  ]){
    const c=ytkCatalog(platform,arch);
    assert.equal(c.target?.asset,asset);assert.equal(c.installationAllowed,false);
    assert.equal(c.trust,'not-established');assert.equal(c.compatibility,'not-verified');
  }
  for(const [platform,arch] of [['linux','arm64'],['win32','arm64'],['darwin','x64'],['freebsd','x64']])
    assert.equal(ytkCatalog(platform,arch).target,null);
});

test('clean profile is inspected without creating directories or probing the binary',t=>{
  const f=fixture(t);
  const report=inspectYtkComponent(f.location);
  assert.equal(report.managed,'absent');assert.equal(report.selection,'none');
  assert.equal(report.registration,'not-configured');assert.equal(report.health,'not-checked');
  assert.equal(report.authorization,'approval-required');assert.equal(existsSync(f.agentDir),false);
  assert.equal(inspectYtkComponent({...f.location,arch:'arm64'}).managed,'unsupported');
  f.managed();
  const present=inspectYtkComponent(f.location);
  assert.equal(present.managed,'present-unverified');assert.equal(present.observedVersion,null);
  assert.equal(present.selection,'none');
  f.register(f.binary);
  const configured=inspectYtkComponent(f.location);
  assert.equal(configured.selection,'managed-candidate');assert.equal(configured.registration,'configured');
  assert.equal(configured.catalog.installationAllowed,false);
  assert.doesNotMatch(JSON.stringify(configured),/PRIVATE_PROJECT|database\.sqlite/);
});

test('external selection is distinct, global deny does not inspect an invalid registry',t=>{
  const f=fixture(t);f.register(process.execPath);
  const external=inspectYtkComponent(f.location);
  assert.equal(external.selection,'external');assert.equal(external.observedVersion,null);
  writeFileSync(join(f.agentDir,'memory.json'),'{invalid');
  writeFileSync(join(f.agentDir,'connectors.json'),JSON.stringify({schema:1,memory:false}));
  const disabled=inspectYtkComponent(f.location);
  assert.equal(disabled.registration,'disabled');assert.equal(disabled.selection,'uninspected');
  assert.equal(disabled.managed,'absent');
});

test('managed slot rejects unsafe types and symlinks without following them',t=>{
  const f=fixture(t);mkdirSync(f.binary,{recursive:true});
  assert.equal(inspectYtkComponent(f.location).managed,'invalid');
  if(process.platform!=='win32'){
    rmSync(f.binary,{recursive:true});symlinkSync(process.execPath,f.binary);
    assert.equal(inspectYtkComponent(f.location).managed,'invalid');
    rmSync(f.binary);f.managed();chmodSync(f.binary,0o777);
    assert.equal(inspectYtkComponent(f.location).managed,'invalid');
  }
});
