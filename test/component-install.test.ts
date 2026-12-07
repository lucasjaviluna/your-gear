import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {mkdtempSync,rmSync,existsSync,readFileSync,readdirSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gunzipSync,gzipSync} from 'node:zlib';
import {extractYtkBinary} from '../src/components/release-archive.ts';
import {approvedYtkRelease,installYtk} from '../src/components/install.ts';
import {ytkCatalog} from '../src/components/catalog.ts';
import type {ReleaseHop} from '../src/components/release-download.ts';

// Produced independently with Go 1.23 archive/tar, compress/gzip, archive/zip
// using the v0.1.13 producer's FileInfoHeader, SetModTime and Deflate.
const tar=Buffer.from('H4sIAAAAAAAA/6osydbNTc3NL6pkoBkwMDAwMDcwANMGmLSBgRESGyRuaGxgbMagYEA7JyFAaXFJYhGDgUFRfn4JPnWE5NE9N0RAcWVeSUZqSWayQlJmXiItU8EoGAWjYBSMgsEEAAEAAP//Wo08NgAIAAA=','base64');
const zip=Buffer.from('UEsDBBQACAAIAAAAIewAAAAAAAAAAAAAAAAOAAkAeXRrLW1lbW9yeS5leGVVVAUAAQAAAAAqrswryUgtyUxWSMrMSyyqBAQAAP//UEsHCDWpdLEWAAAAEAAAAFBLAQIUAxQACAAIAAAAIew1qXSxFgAAABAAAAAOAAkAAAAAAAAAAADAgQAAAAB5dGstbWVtb3J5LmV4ZVVUBQABAAAAAFBLBQYAAAAAAQABAEUAAABbAAAAAAA=','base64');
const payload=Buffer.from('synthetic binary');
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
test('strict archive reader handles Go-produced tar.gz and zip on every host',()=>{
  assert.deepEqual(extractYtkBinary(tar,'linux','x64'),payload);
  assert.deepEqual(extractYtkBinary(tar,'darwin','arm64'),payload);
  assert.deepEqual(extractYtkBinary(zip,'win32','x64'),payload);
  assert.throws(()=>extractYtkBinary(zip,'linux','x64'));
  assert.throws(()=>extractYtkBinary(tar,'win32','arm64'));
});
test('archive reader refuses names, links, extra entries, corruption and truncation',()=>{
  const orig=gunzipSync(tar);
  for(const edit of [
    (b:Buffer)=>b.write('../evil',0,'ascii'),
    (b:Buffer)=>{b[156]=0x32;},
    (b:Buffer)=>{b[345]=1;},
    (b:Buffer)=>{b[512+payload.length]=1;},
    (b:Buffer)=>{b[1024]=1;},
    (b:Buffer)=>{b.write('77777777777',124,'ascii');},
  ]){
    const b=Buffer.from(orig);edit(b);
    b.fill(32,148,156);const sum=b.subarray(0,512).reduce((a,x)=>a+x,0);
    b.write(sum.toString(8).padStart(6,'0')+'\0 ',148,'ascii');
    assert.throws(()=>extractYtkBinary(gzipSync(b),'linux','x64'));
  }
  const c=zip.indexOf(Buffer.from([0x50,0x4b,0x01,0x02]));
  for(const edit of [
    (b:Buffer)=>b.write('../',30,'ascii'),
    (b:Buffer)=>b.write('../',c+46,'ascii'),
    (b:Buffer)=>b.writeUInt32LE(0xa1ff0000,c+38),
    (b:Buffer)=>b.writeUInt16LE(2,b.length-12),
    (b:Buffer)=>b.writeUInt32LE(0xffffffff,c+24),
    (b:Buffer)=>b.writeUInt32LE(0,c+16),
    (b:Buffer)=>{b[55]^=1;},
  ]){
    const b=Buffer.from(zip);edit(b);
    assert.throws(()=>extractYtkBinary(b,'win32','x64'));
  }
  for(const [archive,platform,arch] of [[tar,'linux','x64'],[zip,'win32','x64']] as const){
    assert.throws(()=>extractYtkBinary(archive.subarray(0,-1),platform,arch));
    assert.throws(()=>extractYtkBinary(Buffer.concat([archive,archive]),platform,arch));
  }
});
function setup(t:{after:(fn:()=>void)=>void}){
  const root=mkdtempSync(join(tmpdir(),'gear-install-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const agentDir=join(root,'agent'),catalog=ytkCatalog(),target=catalog.target;
  const signal=new AbortController().signal;
  let requests=0,approvals=0;
  const options={agentDir,signal,interactive:true,approve:async()=>{approvals++;return true;}};
  const archive=process.platform==='win32'?zip:tar;
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const raw=publicKey.export({format:'der',type:'spki'}).subarray(-32);
  const m={artifact:target?.asset,version:catalog.version,goos:process.platform==='win32'?'windows':process.platform,
    goarch:process.arch==='x64'?'amd64':process.arch,format:process.platform==='win32'?'zip':'tar.gz',
    sha256:sha(archive),schemaVersion:'1',protocolVersion:'1',publicKey:raw.toString('hex'),signature:'',ephemeralSignature:false};
  const json=()=>JSON.stringify(m,null,2)+'\n';
  m.signature=sign(null,Buffer.from(json()),privateKey).toString('hex');
  const assets=new Map([
    [m.artifact+'.manifest.json',Buffer.from(json())],[m.artifact+'.sig',Buffer.from(m.signature+'\n')],
    [m.artifact+'.pub',Buffer.from(m.publicKey+'\n')],[m.artifact+'.sha256',Buffer.from(m.sha256+'  '+m.artifact+'\n')],
    [m.artifact,archive],
  ]);
  const hop:ReleaseHop=async url=>{
    requests++;const body=assets.get(url.pathname.split('/').at(-1)!);assert.ok(body);return {kind:'body',body};
  };
  return {agentDir,target,options,approval:{version:catalog.version,trust:{publicKeySha256:sha(raw)}},hop,assets,
    counts:()=>({requests,approvals}),component:join(agentDir,'components','ytk-memory'),slot:join(agentDir,'components','ytk-memory',catalog.version)};
}
test('production policy blocks before approval, filesystem or network',async t=>{
  const f=setup(t);
  assert.equal(approvedYtkRelease(),undefined);
  const r=await installYtk(f.options,undefined,f.hop);
  assert.equal(r.status,'blocked');assert.deepEqual(f.counts(),{requests:0,approvals:0});assert.equal(existsSync(f.agentDir),false);
});
test('signed synthetic fixture publishes only the versioned slot and never overwrites',async t=>{
  const f=setup(t);if(!f.target){t.skip('unsupported native target');return;}
  const phases:string[]=[];
  const r=await installYtk({...f.options,onPhase:p=>phases.push(p)},f.approval,f.hop);
  assert.equal(r.status,'installed');if(r.status!=='installed')assert.fail('expected installed');
  assert.equal(r.registered,false);assert.equal(r.activated,false);
  assert.deepEqual(phases,['metadata','archive','verified','extracting','publishing']);
  assert.deepEqual(readFileSync(join(f.slot,f.target.binary)),payload);
  assert.equal(JSON.parse(readFileSync(join(f.slot,'installation.json'),'utf8')).binarySha256,sha(payload));
  assert.deepEqual(readdirSync(f.component),['0.1.13']);
  assert.equal(existsSync(join(f.agentDir,'memory.json')),false);
  assert.equal((await installYtk(f.options,f.approval,f.hop)).status,'blocked');
  assert.deepEqual(f.counts(),{requests:5,approvals:1});
});
test('rejection, existing lock, tamper and cancel leave no published slot',async t=>{
  const f=setup(t);if(!f.target){t.skip('unsupported native target');return;}
  assert.equal((await installYtk({...f.options,approve:async()=>false},f.approval,f.hop)).status,'rejected');
  assert.equal(existsSync(f.agentDir),false);
  mkdirSync(join(f.component,'.install-lock'),{recursive:true,mode:0o700});
  await assert.rejects(installYtk(f.options,f.approval,f.hop));
  assert.equal(f.counts().requests,0);assert.equal(existsSync(join(f.component,'.install-lock')),true);
  rmSync(join(f.component,'.install-lock'),{recursive:true});
  const original=f.assets.get(f.target.asset)!;
  f.assets.set(f.target.asset,Buffer.from('tampered'));
  await assert.rejects(installYtk(f.options,f.approval,f.hop));
  assert.equal(existsSync(f.slot),false);assert.deepEqual(readdirSync(f.component),[]);
  f.assets.set(f.target.asset,original);
  const abort=new AbortController();
  await assert.rejects(installYtk({...f.options,signal:abort.signal,onPhase:p=>{if(p==='publishing')abort.abort();}},f.approval,f.hop));
  assert.equal(existsSync(f.slot),false);assert.deepEqual(readdirSync(f.component),[]);
});
test('destination appearing during review or transport is never silently replaced',async t=>{
  const f=setup(t);if(!f.target){t.skip('unsupported native target');return;}
  await assert.rejects(installYtk({...f.options,approve:async()=>{mkdirSync(f.slot,{recursive:true,mode:0o700});return true;}},f.approval,f.hop));
  assert.equal(f.counts().requests,0);assert.equal(existsSync(f.slot),true);
  rmSync(f.slot,{recursive:true});
  let created=false;
  await assert.rejects(installYtk(f.options,f.approval,async(url,max,signal)=>{
    if(!created){created=true;mkdirSync(f.slot);writeFileSync(join(f.slot,'external'),'keep');}
    return f.hop(url,max,signal);
  }));
  assert.equal(readFileSync(join(f.slot,'external'),'utf8'),'keep');
});

test('independently pinned binary mismatch refuses publication even with valid archive signature',async t=>{
  const f=setup(t);if(!f.target){t.skip('unsupported native target');return;}
  await assert.rejects(installYtk(f.options,{...f.approval,binarySha256:'0'.repeat(64)},f.hop));
  assert.equal(existsSync(f.slot),false);
  assert.deepEqual(readdirSync(f.component),[]);
});
