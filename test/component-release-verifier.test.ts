import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {verifyYtkRelease,MAX_MANIFEST_BYTES,type ReleaseBundle} from '../src/components/release-verifier.ts';

// Independent fixture: generated with Go encoding/json.MarshalIndent and
// crypto/ed25519.Sign using seed bytes 0..31. Never a production trust root.
const fixtureManifest={
  artifact:'ytk-memory_0.1.13_linux_amd64.tar.gz',
  version:'0.1.13',goos:'linux',goarch:'amd64',format:'tar.gz',
  sha256:'12bab55f871fb7d2625ec69409a6d2d7161b43813283173f69512d2874aba9f2',
  schemaVersion:'1',protocolVersion:'1',
  publicKey:'03a107bff3ce10be1d70dd18e74bc09967e4d6309ba50d5f1ddc8664125531b8',
  signature:'888f18f2fccbe2bc9135d9da51f2bca3559c41c57188986ad76020985e3bf3b18c97efe93a532db0dce2a69354c70c178581eeb1bebad09ca9a69ea0040d030c',
  ephemeralSignature:false,
};
const trusted={publicKeySha256:'56475aa75463474c0285df5dbf2bcab73da651358839e9b77481b2eab107708c'};
const encode=(s:string)=>Buffer.from(s,'utf8');
const json=(m:object)=>JSON.stringify(m,null,2)+'\n';
function bundle(m=fixtureManifest,archive=encode('synthetic YTK archive')):ReleaseBundle{
  return {archive,manifest:encode(json(m)),signature:encode(m.signature+'\n'),
    publicKey:encode(m.publicKey+'\n'),checksum:encode(m.sha256+'  '+m.artifact+'\n')};
}
test('YTK Go-generated signature verifies with independently pinned key',()=>{
  const result=verifyYtkRelease(bundle(),trusted,'linux','x64');
  assert.equal(result.verification,'signature-and-digest-valid');
  assert.equal(result.sha256,fixtureManifest.sha256);
  assert.equal(result.installationAllowed,false);
});
test('no trust root, wrong fingerprint, unsupported target, and cross-platform substitution fail',()=>{
  assert.throws(()=>verifyYtkRelease(bundle(),undefined,'linux','x64'),/confianza/);
  assert.throws(()=>verifyYtkRelease(bundle(),{publicKeySha256:'0'.repeat(64)},'linux','x64'));
  assert.throws(()=>verifyYtkRelease(bundle(),trusted,'linux','arm64'),/Plataforma/);
  assert.throws(()=>verifyYtkRelease(bundle(),trusted,'win32','x64'));
});
test('archive, manifest, detached signature, key and checksum tampering fail',()=>{
  const b=bundle();
  for(const corrupt of [
    {...b,archive:encode('tampered')},
    {...b,signature:encode('0'.repeat(128)+'\n')},
    {...b,publicKey:encode('0'.repeat(64)+'\n')},
    {...b,checksum:encode('0'.repeat(64)+'  '+fixtureManifest.artifact+'\n')},
    {...b,manifest:encode(json({...fixtureManifest,extra:'ignored'}))},
    {...b,manifest:encode(json(fixtureManifest).replace('"version": "0.1.13",','"version": "0.1.13",\n  "version": "0.1.13",'))},
    {...b,manifest:Buffer.alloc(MAX_MANIFEST_BYTES+1)},
    {...b,manifest:Buffer.from([0xff])},
    {...b,manifest:encode(json(fixtureManifest)+'\n')},
    bundle({...fixtureManifest,version:'0.1.14'}),
    bundle({...fixtureManifest,schemaVersion:'2'}),
    bundle({...fixtureManifest,protocolVersion:'2'}),
    bundle({...fixtureManifest,ephemeralSignature:true}),
    bundle({...fixtureManifest,artifact:'../ytk-memory'}),
    bundle({...fixtureManifest,signature:'0'.repeat(128)}),
  ])assert.throws(()=>verifyYtkRelease(corrupt,trusted,'linux','x64'));
});
test('valid self-signed alternate key does not override the pinned fingerprint',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const raw=publicKey.export({type:'spki',format:'der'}).subarray(-32);
  const m={...fixtureManifest,publicKey:raw.toString('hex'),signature:''};
  m.signature=sign(null,encode(json(m)),privateKey).toString('hex');
  assert.throws(()=>verifyYtkRelease(bundle(m),trusted,'linux','x64'));
  const syntheticTrust={publicKeySha256:createHash('sha256').update(raw).digest('hex')};
  assert.equal(verifyYtkRelease(bundle(m),syntheticTrust,'linux','x64').installationAllowed,false);
});
test('Windows ZIP and macOS tar.gz bind signed metadata to exact platform',()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const raw=publicKey.export({type:'spki',format:'der'}).subarray(-32);
  const syntheticTrust={publicKeySha256:createHash('sha256').update(raw).digest('hex')};
  for(const [platform,arch,goos,goarch,format] of [
    ['win32','x64','windows','amd64','zip'],
    ['darwin','arm64','darwin','arm64','tar.gz'],
  ]){
    const m={...fixtureManifest,artifact:'ytk-memory_0.1.13_'+goos+'_'+goarch+'.'+format,goos,goarch,format,
      publicKey:raw.toString('hex'),signature:''};
    m.signature=sign(null,encode(json(m)),privateKey).toString('hex');
    assert.equal(verifyYtkRelease(bundle(m),syntheticTrust,platform,arch).artifact,m.artifact);
    assert.throws(()=>verifyYtkRelease(bundle(m),syntheticTrust,'linux','x64'));
    const ephemeral={...m,signature:'',ephemeralSignature:true};
    ephemeral.signature=sign(null,encode(json(ephemeral)),privateKey).toString('hex');
    assert.throws(()=>verifyYtkRelease(bundle(ephemeral),syntheticTrust,platform,arch));
  }
});
