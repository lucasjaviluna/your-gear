import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,rmSync,writeFileSync,readFileSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateMetadata,checkPack,licenseInventory,sha256,verifyRelease,readJson} from '../scripts/release-lib.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const manifest=readJson(join(root,'package.json')),lock=readJson(join(root,'package-lock.json'));
test('candidate is private, prerelease, no license grant, lock and exact runtime dependencies agree',()=>{
  validateMetadata(manifest,lock);
  assert.throws(()=>validateMetadata({...manifest,private:false},lock));
  assert.throws(()=>validateMetadata({...manifest,license:'MIT'},lock));
  assert.throws(()=>validateMetadata({...manifest,version:'1.0.0'},lock));
  assert.throws(()=>validateMetadata(manifest,{...lock,version:'0.0.0'}));
});
const required=['package.json','README.md','CHANGELOG.md','NOTICE.md','npm-shrinkwrap.json','dist/cli.js','docs/milestones/milestone-10.md','docs/operations/release.md'];
const pack=files=>({name:manifest.name,version:manifest.version,filename:'your-gear-'+manifest.version+'.tgz',files:files.map(path=>({path}))});
test('pack allowlist excludes hidden files, arbitrary data, traversal and duplicate entries',()=>{
  checkPack(pack(required),manifest);
  for(const f of ['.env','docs/.env.md','docs/../secret.md','dist/config.json','node_modules/x','src/cli.ts','dist/.secret.js','docs/data.json'])
    assert.throws(()=>checkPack(pack([...required,f]),manifest));
  assert.throws(()=>checkPack(pack([...required,required[0]]),manifest));
  assert.throws(()=>checkPack(pack(required.filter(f=>f!=='npm-shrinkwrap.json')),manifest));
});
test('license inventory records missing declarations without implying legal approval',()=>{
  const r=licenseInventory({packages:{'':{},'node_modules/b':{version:'2',license:'MIT'},'node_modules/a':{version:'1',dev:true}}});
  assert.equal(r.reviewStatus,'pending');
  assert.deepEqual(r.packages,[{path:'node_modules/a',version:'1',license:null,devOnly:true,optional:false},{path:'node_modules/b',version:'2',license:'MIT',devOnly:false,optional:false}]);
});
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'gear-release-check-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const filename='your-gear-'+manifest.version+'.tgz',files={[filename]:'fixture tar bytes','licenses.json':'{}'};
  for(const [name,data] of Object.entries(files))writeFileSync(join(dir,name),data);
  const meta={schema:1,name:manifest.name,version:manifest.version,sourceCommit:'a'.repeat(40),channel:'candidate-private',reproducibility:'two-independent-builds-same-host',
    files:Object.fromEntries(Object.entries(files).map(([name,data])=>[name,{bytes:Buffer.byteLength(data),sha256:sha256(data)}]))};
  const save=()=>writeFileSync(join(dir,'release.json'),JSON.stringify(meta));
  save();
  return {dir,meta,save,filename};
}
test('release verification rejects corruption, extra files and unexpected filenames',t=>{
  const f=fixture(t);
  assert.equal(verifyRelease(f.dir).version,manifest.version);
  writeFileSync(join(f.dir,f.filename),'modified');
  assert.throws(()=>verifyRelease(f.dir));
  writeFileSync(join(f.dir,f.filename),'fixture tar bytes');
  writeFileSync(join(f.dir,'extra'),'extra');
  assert.throws(()=>verifyRelease(f.dir));
  rmSync(join(f.dir,'extra'));
  f.meta.files['../outside']=f.meta.files[f.filename];delete f.meta.files[f.filename];f.save();
  assert.throws(()=>verifyRelease(f.dir));
});
test('manifest does not treat verification as signature or production authorization',t=>{
  const f=fixture(t);f.meta.channel='production';f.save();assert.throws(()=>verifyRelease(f.dir));
  f.meta.channel='candidate-private';f.meta.sourceCommit='not-a-commit';f.save();assert.throws(()=>verifyRelease(f.dir));
});
