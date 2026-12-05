import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,copyFileSync,readFileSync,writeFileSync,rmSync,existsSync,lstatSync,constants} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {command,npm,readJson,validateMetadata,checkPack,licenseInventory,sha256,verifyRelease} from './release-lib.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
assert.equal(process.argv.length,2,'Uso: npm run release:pack');
const manifest=readJson(join(root,'package.json')),lock=readJson(join(root,'package-lock.json'));
validateMetadata(manifest,lock);
const npmVersion=npm(['--version'],root).trim();
assert.match(npmVersion,/^(10|11)\./,'El candidato requiere npm 10/11; npm 12 no conserva el contrato shrinkwrap.');
const sourceCommit=command('git',['rev-parse','HEAD'],root).trim();
assert.match(sourceCommit,/^[a-f0-9]{40}$/);
const clean=()=>assert.equal(command('git',['status','--porcelain','--untracked-files=all'],root).trim(),'','Requiere checkout limpio.');
clean();
const destination=join(root,'release-artifacts',manifest.version);
assert.ok(!existsSync(destination),'El directorio de versión ya existe; no se sobrescriben candidatos.');
const temp=mkdtempSync(join(tmpdir(),'gear-release-'));
try{
  const docs=command('git',['ls-files','-z','--','docs'],root).split('\0').filter(p=>/^docs\/[A-Za-z0-9_./-]+\.md$/.test(p));
  const make=(id)=>{
    const stage=join(temp,id,'stage'),out=join(temp,id,'out');
    mkdirSync(stage,{recursive:true});mkdirSync(out,{recursive:true});
    // Build into a fresh directory: dist from a previous version never enters the candidate.
    command(process.execPath,[join(root,'node_modules','typescript','bin','tsc'),'-p',join(root,'tsconfig.build.json'),'--outDir',join(stage,'dist')],root);
    for(const name of ['package.json','README.md','CHANGELOG.md','NOTICE.md',...docs]){
      const from=join(root,name),to=join(stage,name);
      assert.ok(lstatSync(from).isFile(),'Entrada no regular: '+name);
      mkdirSync(dirname(to),{recursive:true});copyFileSync(from,to,constants.COPYFILE_EXCL);
    }
    // npm 10/11 honor shrinkwrap inside a published/installed CLI tarball.
    // Generate only in staging, leaving the development lockfile untouched.
    writeFileSync(join(stage,'npm-shrinkwrap.json'),JSON.stringify(lock,null,2)+'\n',{flag:'wx'});
    const packed=JSON.parse(npm(['pack','--json','--ignore-scripts','--pack-destination',out],stage));
    assert.equal(packed.length,1);checkPack(packed[0],manifest);
    const path=join(out,packed[0].filename);
    return {path,name:packed[0].filename,bytes:readFileSync(path)};
  };
  const a=make('first'),b=make('second');
  assert.equal(sha256(a.bytes),sha256(b.bytes),'Los dos builds independientes no produjeron el mismo tarball.');
  clean();
  const licenses=Buffer.from(JSON.stringify(licenseInventory(lock),null,2)+'\n');
  const files={[a.name]:{bytes:a.bytes.length,sha256:sha256(a.bytes)},'licenses.json':{bytes:licenses.length,sha256:sha256(licenses)}};
  const meta={schema:1,name:manifest.name,version:manifest.version,sourceCommit,channel:'candidate-private',
    reproducibility:'two-independent-builds-same-host',node:process.versions.node,npm:npmVersion,
    platform:process.platform,arch:process.arch,lockSha256:sha256(readFileSync(join(root,'package-lock.json'))),files};
  mkdirSync(dirname(destination),{recursive:true});
  mkdirSync(destination); // exclusive version directory, no automatic overwrite
  copyFileSync(a.path,join(destination,a.name),constants.COPYFILE_EXCL);
  writeFileSync(join(destination,'licenses.json'),licenses,{flag:'wx'});
  writeFileSync(join(destination,'release.json'),JSON.stringify(meta,null,2)+'\n',{flag:'wx'});
  verifyRelease(destination);
  console.log(JSON.stringify(meta,null,2));
}finally{rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
