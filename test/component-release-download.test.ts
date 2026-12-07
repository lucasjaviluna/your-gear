import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {checkVerifiedYtkReleaseMetadata,downloadVerifiedYtkRelease,type ReleaseHop} from '../src/components/release-download.ts';
import {MAX_MANIFEST_BYTES,MAX_RELEASE_BYTES} from '../src/components/release-verifier.ts';
import {ytkCatalog} from '../src/components/catalog.ts';

function fixture(platform='linux',arch='x64'){
  const target=ytkCatalog(platform,arch).target!;
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const raw=publicKey.export({type:'spki',format:'der'}).subarray(-32);
  const hash=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
  const archive=Buffer.from('synthetic package, not an executable');
  const m={artifact:target.asset,version:'0.1.13',goos:platform==='win32'?'windows':platform,
    goarch:arch==='x64'?'amd64':arch,format:platform==='win32'?'zip':'tar.gz',
    sha256:hash(archive),schemaVersion:'1',protocolVersion:'1',publicKey:raw.toString('hex'),
    signature:'',ephemeralSignature:false};
  const json=()=>JSON.stringify(m,null,2)+'\n';
  m.signature=sign(null,Buffer.from(json()),privateKey).toString('hex');
  const bodies=new Map<string,Uint8Array>([
    [target.asset+'.manifest.json',Buffer.from(json())],
    [target.asset+'.sig',Buffer.from(m.signature+'\n')],
    [target.asset+'.pub',Buffer.from(m.publicKey+'\n')],
    [target.asset+'.sha256',Buffer.from(m.sha256+'  '+target.asset+'\n')],
    [target.asset,archive],
  ]);
  const calls:{url:string;max:number}[]=[];
  const hop:ReleaseHop=async(url,max)=>{
    calls.push({url:url.href,max});
    const body=bodies.get(url.pathname.split('/').at(-1)!);
    assert.ok(body);
    return {kind:'body',body};
  };
  return {options:{platform,arch,trust:{publicKeySha256:hash(raw)}},target,archive,bodies,calls,hop};
}

test('metadata first and verified archive for each catalog target, no installation authority',async()=>{
  for(const [platform,arch] of [['linux','x64'],['win32','x64'],['darwin','arm64']]){
    const f=fixture(platform,arch),phases:string[]=[];
    const result=await downloadVerifiedYtkRelease({...f.options,onPhase:p=>phases.push(p)},f.hop);
    const base='https://github.com/lucasjaviluna/your-team-knowledge/releases/download/v0.1.13/'+f.target.asset;
    assert.deepEqual(f.calls.map(c=>c.url),['.manifest.json','.sig','.pub','.sha256',''].map(s=>base+s));
    assert.deepEqual(f.calls.map(c=>c.max),[MAX_MANIFEST_BYTES,129,65,512,MAX_RELEASE_BYTES]);
    assert.deepEqual(phases,['metadata','archive','verified']);
    assert.deepEqual(result.archive,f.archive);
    assert.equal(result.verification.verification,'signature-and-digest-valid');
    assert.equal(result.verification.installationAllowed,false);
  }
});
test('missing trust, unsupported target and cancellation block all transport',async()=>{
  const f=fixture();
  await assert.rejects(downloadVerifiedYtkRelease({...f.options,trust:undefined},f.hop),/confianza/);
  await assert.rejects(downloadVerifiedYtkRelease({...f.options,platform:'linux',arch:'arm64'},f.hop),/Plataforma/);
  const controller=new AbortController();controller.abort();
  await assert.rejects(downloadVerifiedYtkRelease({...f.options,signal:controller.signal},f.hop));
  assert.equal(f.calls.length,0);
});
test('wrong root or corrupt metadata prevents archive request',async()=>{
  const f=fixture();
  await assert.rejects(downloadVerifiedYtkRelease({...f.options,trust:{publicKeySha256:'0'.repeat(64)}},f.hop));
  assert.equal(f.calls.length,4);
  f.calls.length=0;
  f.bodies.set(f.target.asset+'.manifest.json',Buffer.alloc(MAX_MANIFEST_BYTES+1));
  await assert.rejects(downloadVerifiedYtkRelease(f.options,f.hop));
  assert.equal(f.calls.length,1);
});
test('tampered archive rejected and progress never reports verified',async()=>{
  const f=fixture(),phases:string[]=[];
  f.bodies.set(f.target.asset,Buffer.from('corrupted'));
  await assert.rejects(downloadVerifiedYtkRelease({...f.options,onPhase:p=>phases.push(p)},f.hop));
  assert.deepEqual(phases,['metadata','archive']);
});
test('only exact HTTPS release asset redirect hosts, with bounded redirects',async()=>{
  const f=fixture();
  for(const location of [
    'http://release-assets.githubusercontent.com/a','https://evil.example/a',
    'https://release-assets.githubusercontent.com.evil.example/a',
    'https://user:password@release-assets.githubusercontent.com/a',
    'https://release-assets.githubusercontent.com:8443/a',
    'https://release-assets.githubusercontent.com/a#fragment','/relative',
  ]){
    let calls=0;
    await assert.rejects(downloadVerifiedYtkRelease(f.options,async()=>{calls++;return {kind:'redirect',location};}));
    assert.equal(calls,1);
  }
  let calls=0;
  await assert.rejects(downloadVerifiedYtkRelease(f.options,async()=>{calls++;return {kind:'redirect',location:'https://release-assets.githubusercontent.com/asset?signature=synthetic'};}));
  assert.equal(calls,4);
  let pending:Uint8Array|undefined,redirects=0;
  const result=await downloadVerifiedYtkRelease(f.options,async(url)=>{
    if(url.hostname==='github.com'){
      pending=f.bodies.get(url.pathname.split('/').at(-1)!);
      redirects++;return {kind:'redirect',location:'https://release-assets.githubusercontent.com/asset?signature=synthetic'};
    }
    assert.equal(url.hostname,'release-assets.githubusercontent.com');assert.ok(pending);
    return {kind:'body',body:pending};
  });
  assert.equal(redirects,5);assert.deepEqual(result.archive,f.archive);
});
test('cancelled or failed transport never reaches next asset; diagnostics omit URL',async()=>{
  const f=fixture(),controller=new AbortController();let calls=0;
  await assert.rejects(downloadVerifiedYtkRelease({...f.options,signal:controller.signal},async()=>{
    calls++;controller.abort();return {kind:'body',body:Buffer.from('late')};
  }));
  assert.equal(calls,1);
  await assert.rejects(downloadVerifiedYtkRelease(f.options,async()=>{throw new Error('PRIVATE_SIGNED_URL');}),
    error=>error instanceof Error&&!error.message.includes('PRIVATE_SIGNED_URL'));
});

test('remote metadata check verifies signature without requesting archive or granting install',async()=>{
  const f=fixture();
  const result=await checkVerifiedYtkReleaseMetadata(f.options,f.hop);
  assert.equal(f.calls.length,4);
  assert.equal(result.verification,'signature-valid');
  assert.equal(result.installationAllowed,false);
  await assert.rejects(checkVerifiedYtkReleaseMetadata({...f.options,trust:undefined},f.hop));
  assert.equal(f.calls.length,4);
});
