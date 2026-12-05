import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFileSync,lstatSync,readdirSync} from 'node:fs';
import {join} from 'node:path';

export const sha256=data=>createHash('sha256').update(data).digest('hex');
export function command(executable,args,cwd,env=process.env,timeout=180000){
  const result=spawnSync(executable,args,{cwd,env,encoding:'utf8',timeout,maxBuffer:8*1024*1024});
  if(result.error||result.status!==0)throw new Error('Falló '+args[0]+' ('+(result.error?.code??result.status)+'). Revisá el comando local y su entorno.');
  return result.stdout;
}
export function npm(args,cwd,env=process.env,timeout=180000){
  assert.ok(process.env.npm_execpath,'Ejecutá mediante npm run.');
  return command(process.execPath,[process.env.npm_execpath,...args],cwd,env,timeout);
}
export function readJson(path){return JSON.parse(readFileSync(path,'utf8'));}
export function validateMetadata(manifest,lock){
  assert.equal(manifest.name,'your-gear');
  assert.match(manifest.version,/^0\.\d+\.\d+-rc\.[1-9]\d*$/);
  assert.equal(manifest.private,true);assert.equal(manifest.license,'UNLICENSED');
  assert.equal(lock.name,manifest.name);assert.equal(lock.version,manifest.version);
  assert.equal(lock.lockfileVersion,3);
  const root=lock.packages[''];
  assert.equal(root.version,manifest.version);assert.equal(root.license,manifest.license);
  assert.deepEqual(root.dependencies,manifest.dependencies);
  assert.deepEqual(root.devDependencies,manifest.devDependencies);
  for(const [name,version] of Object.entries(manifest.dependencies))assert.equal(lock.packages['node_modules/'+name]?.version,version);
}
export function checkPack(p,manifest){
  assert.equal(p.name,manifest.name);assert.equal(p.version,manifest.version);
  assert.equal(p.filename,'your-gear-'+manifest.version+'.tgz');
  assert.ok(Array.isArray(p.files));
  const names=new Set(p.files.map(f=>f.path));
  assert.equal(names.size,p.files.length);
  for(const f of names){
    assert.ok(!f.includes('\\')&&!f.split('/').some(v=>v==='..'||v.startsWith('.')),'Entrada inesperada');
    assert.ok(['package.json','README.md','CHANGELOG.md','NOTICE.md','npm-shrinkwrap.json'].includes(f)||
      /^dist\/[A-Za-z0-9_./-]+\.js$/.test(f)||/^docs\/[A-Za-z0-9_./-]+\.md$/.test(f),'Entrada inesperada: '+f);
  }
  for(const f of ['package.json','README.md','CHANGELOG.md','NOTICE.md','npm-shrinkwrap.json','dist/cli.js','docs/milestones/milestone-10.md','docs/operations/release.md'])assert.ok(names.has(f),'Falta '+f);
}
export function licenseInventory(lock){
  const packages=Object.entries(lock.packages).filter(([path])=>path!=='').map(([path,p])=>({
    path,version:p.version??null,license:typeof p.license==='string'?p.license:null,devOnly:p.dev===true,optional:p.optional===true
  })).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return {schema:1,source:'package-lock.json',reviewStatus:'pending',packages};
}
export function readRegular(path,maxBytes){
  const s=lstatSync(path);assert.ok(s.isFile()&&s.nlink===1&&s.size<=maxBytes,'Archivo no regular o fuera de límite.');
  return readFileSync(path);
}
export function verifyRelease(dir){
  const meta=JSON.parse(readRegular(join(dir,'release.json'),65536).toString('utf8'));
  assert.equal(meta.schema,1);assert.equal(meta.name,'your-gear');assert.match(meta.version,/^0\.\d+\.\d+-rc\.[1-9]\d*$/);
  assert.match(meta.sourceCommit,/^[a-f0-9]{40}$/);assert.equal(meta.channel,'candidate-private');
  assert.equal(meta.reproducibility,'two-independent-builds-same-host');
  const filename='your-gear-'+meta.version+'.tgz';
  assert.deepEqual(Object.keys(meta.files).sort(),[filename,'licenses.json'].sort());
  assert.deepEqual(readdirSync(dir).sort(),[filename,'licenses.json','release.json'].sort());
  for(const [file,info] of Object.entries(meta.files)){
    const data=readRegular(join(dir,file),32*1024*1024);
    assert.equal(data.length,info.bytes);assert.equal(sha256(data),info.sha256);
  }
  return meta;
}
