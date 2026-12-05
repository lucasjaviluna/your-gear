import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {npm,command,readJson,sha256,verifyRelease} from './release-lib.mjs';
assert.equal(process.argv.length,4,'Uso: npm run release:upgrade-check -- BASELINE_TGZ DIRECTORIO_CANDIDATO');
const baseline=resolve(process.argv[2]),candidate=resolve(process.argv[3]),meta=verifyRelease(candidate);
const candidateTar=join(candidate,'your-gear-'+meta.version+'.tgz');
const temp=mkdtempSync(join(tmpdir(),'gear-upgrade-'));
try{
  const cwd=join(temp,'workspace with spaces'),home=join(temp,'home'),agent=join(home,'.your-gear');
  mkdirSync(cwd);mkdirSync(agent,{recursive:true});
  const env={...process.env};
  for(const key of Object.keys(env))if(key.startsWith('YOUR_GEAR_')||key.startsWith('PI_'))delete env[key];
  Object.assign(env,{HOME:home,USERPROFILE:home,NO_COLOR:'1'});
  writeFileSync(join(cwd,'package.json'),JSON.stringify({name:'gear-upgrade-fixture',private:true,scripts:{gear:'your-gear'}}));
  writeFileSync(join(agent,'config.json'),'{"provider":"openai","model":"fixture-only"}\n');
  writeFileSync(join(agent,'connectors.json'),'{"schema":1,"memory":false,"mcp":false,"rag":false}\n');
  const install=(tar,version)=>{
    npm(['install','--save-exact','--ignore-scripts','--omit=dev','--no-audit','--no-fund','--prefer-offline',tar],cwd,env,360000);
    assert.equal(readJson(join(cwd,'node_modules','your-gear','package.json')).version,version);
    assert.equal(npm(['run','--silent','gear','--','--version'],cwd,env).trim(),version);
    assert.match(npm(['run','--silent','gear','--','--help'],cwd,env),/Uso: your-gear/);
    assert.match(npm(['run','--silent','gear','--','tui','--preview'],cwd,env),/YOUR GEAR/);
    const config=JSON.parse(npm(['run','--silent','gear','--','config','show'],cwd,env));
    assert.equal(config.settings.roles[0].model,'fixture-only');
    assert.equal(config.settings.roles[0].modelSource,'user');
  };
  install(baseline,'0.0.0');
  // Produce a real old-schema trace on the early validation path, without
  // loading a model or sending a prompt. A nonzero exit is expected.
  const {spawnSync}=await import('node:child_process');
  const result=spawnSync(process.execPath,[process.env.npm_execpath,'run','--silent','gear','--','--analyze-only','fixture'],{
    cwd,env:{...env,YOUR_GEAR_TIMEOUT_MS:'invalid',YOUR_GEAR_TELEMETRY:'1',YOUR_GEAR_TELEMETRY_STORAGE:'1'},encoding:'utf8',timeout:60000,maxBuffer:2*1024*1024});
  assert.equal(result.status,1);assert.match(result.stderr,/YOUR_GEAR_TIMEOUT_MS/);
  const readHistory=()=>JSON.parse(npm(['run','--silent','gear','--','telemetry','report'],cwd,env));
  const before=readHistory();assert.equal(before.report.totals.complete,1);
  const snapshot=()=>{
    const names=['config.json','connectors.json',...readdirSync(join(agent,'telemetry')).filter(n=>n.endsWith('.jsonl')).map(n=>'telemetry/'+n)];
    return Object.fromEntries(names.sort().map(n=>[n,sha256(readFileSync(join(agent,n)))]));
  };
  const expected=snapshot();
  install(candidateTar,meta.version);
  assert.deepEqual(snapshot(),expected);assert.deepEqual(readHistory(),before);
  install(baseline,'0.0.0');
  assert.deepEqual(snapshot(),expected);assert.deepEqual(readHistory(),before);
  console.log(JSON.stringify({status:'passed',versions:['0.0.0',meta.version,'0.0.0'],preserved:Object.keys(expected),scope:'isolated local npm install; existing preferences and telemetry, no model or automatic migration'},null,2));
}finally{rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
