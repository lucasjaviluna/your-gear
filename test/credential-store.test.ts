import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {managedApiKey,secretServiceStore,nativeCredentialStore,macKeychainStore,windowsCredentialStore,validSecret,PORTABLE_SECRET_LIMIT} from '../src/configuration/credential-store.ts';
import {readConfiguration} from '../src/config.ts';
import {runDeveloperCommand} from '../src/developer/commands.ts';
import {TuiSession,parseLaunch,choices} from '../src/tui/session.ts';
import {renderShell} from '../src/tui/layout.ts';

test('secret service uses only fixed attributes; secret goes through stdin, never argv',async()=>{
  const calls:{args:readonly string[];input?:string}[]=[];
  const store=secretServiceStore(async(args,input)=>{calls.push({args,input});return args[0]==='lookup'?'fixture-private-key':'';});
  const signal=new AbortController().signal;
  await store.save('openai','fixture-private-key',signal);
  assert.equal(await store.lookup('openai',signal),'fixture-private-key');
  await store.clear('openai',signal);
  assert.equal(calls[0].input,'fixture-private-key');
  assert.doesNotMatch(JSON.stringify(calls.map(c=>c.args)),/fixture-private-key/);
  assert.deepEqual(calls[0].args.slice(2),calls[1].args.slice(1));
  assert.deepEqual(calls[1].args.slice(1),calls[2].args.slice(1));
  await assert.rejects(store.save('openai','bad\nsecret',signal),/inválida/);
  const broken=secretServiceStore(async()=>{throw Error('fixture-private-key');});
  await assert.rejects(broken.lookup('openai',signal),e=>!String(e).includes('fixture-private-key'));
  assert.equal(nativeCredentialStore('freebsd'),undefined);
  assert.equal(validSecret('secret\n'),false);
  await assert.rejects(store.save('openai\n','key',signal),/Proveedor/);
});
test('runtime only resolves managed key for explicit bound API; env wins',async()=>{
  let count=0;
  const store=secretServiceStore(async()=>{count++;return 'fixture-private-key';});
  const signal=new AbortController().signal,auth={schema:1,mode:'api-key',provider:'openai'} as const;
  assert.equal(await managedApiKey({schema:1},{YOUR_GEAR_AUTH_MODE:'api-key'},'openai',signal,store),undefined);
  assert.equal(await managedApiKey(auth,{YOUR_GEAR_AUTH_MODE:'pi-subscription'},'openai',signal,store),undefined);
  assert.equal(await managedApiKey(auth,{YOUR_GEAR_API_KEY:'external'},'openai',signal,store),undefined);
  await assert.rejects(managedApiKey(auth,{},'anthropic',signal,store),/proveedor API autorizado/);
  assert.equal(count,0);
  const key=await managedApiKey(auth,{},'openai',signal,store);
  assert.equal(readConfiguration(['hola'],{}, {},'planner',auth,key).apiKey,'fixture-private-key');
  assert.equal(readConfiguration(['hola'],{YOUR_GEAR_AUTH_MODE:'pi-subscription'}, {},'default',auth,key).apiKey,undefined);
  assert.equal(count,1);
});
test('credential mutation requires gate and separate secret input; no output contains value',async t=>{
  const root=mkdtempSync(join(tmpdir(),'gear-keyring-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'project'),agentDir=join(root,'user');mkdirSync(cwd);mkdirSync(agentDir);
  writeFileSync(join(agentDir,'authentication.json'),'{"schema":1,"mode":"api-key","provider":"openai"}');
  let secret='',prompts=0;
  const store=secretServiceStore(async(args,input)=>{if(args[0]==='store')secret=input!;if(args[0]==='clear')secret='';return args[0]==='lookup'?secret:'';});
  const signal=new AbortController().signal;
  const ports={cwd,agentDir,env:{},interactive:true,signal,credentialStore:store,ask:async()=>assert.fail('ordinary input'),askSecret:async()=>{prompts++;return 'fixture-private-key';},approve:async()=>false};
  const denied=await runDeveloperCommand(['config','credential','set'],ports);
  assert.equal(denied.exitCode,1);assert.equal(prompts,0);
  await assert.rejects(runDeveloperCommand(['config','credential','set'],{...ports,approve:async()=>true,askSecret:async()=>''}),/vacía/);
  assert.equal(secret,'');
  await assert.rejects(runDeveloperCommand(['config','credential','set','fixture-private-key'],ports),/Uso/);
  const saved=await runDeveloperCommand(['config','credential','set'],{...ports,approve:async()=>true});
  assert.equal(secret,'fixture-private-key');assert.doesNotMatch(JSON.stringify(saved),/fixture-private-key/);
  const checked=await runDeveloperCommand(['config','credential','check'],ports);
  assert.doesNotMatch(JSON.stringify(checked),/fixture-private-key/);
  await runDeveloperCommand(['config','credential','remove'],{...ports,approve:async()=>true});assert.equal(secret,'');
});
test('TUI secret gate is distinct from ordinary response and never renders entered value',async()=>{
  const s=new TuiSession(parseLaunch([]),async(args,p,c)=>{
    if(args[0]==='config'){
      const value=await p.askSecret!('Clave oculta',c.signal,()=>c.abort());
      assert.equal(value,'fixture-private-key');
    }
    return {exitCode:0,cleanupFailed:false,cleanupUncertain:false};
  });
  s.selectNext(-1);await s.openSettingsCenter();s.moveSettingsSection(1);s.moveSettingsField(1);s.startSettingsEdit();s.moveSettingsChoice(1);
  const run=s.saveSettingsValue('');
  await new Promise<void>(r=>setImmediate(r));
  assert.equal(s.gate?.kind,'secret');assert.equal(choices(s.gate!),undefined);
  assert.doesNotMatch(renderShell(s,80,16,{title:'YOUR GEAR',workspace:'fixture',inputLine:'[entrada oculta]',color:false}).lines.join('\n'),/fixture-private-key/);
  s.answer(s.gate!.id,'fixture-private-key');await run;
  assert.doesNotMatch(JSON.stringify(s.queries),/fixture-private-key/);
});

test('Windows adapter uses fixed script and private stdin, validates protocol and limits',async()=>{
  const calls:{args:readonly string[];input?:string}[]=[];
  let value='';
  const store=windowsCredentialStore(async(args,input)=>{
    calls.push({args,input});
    const [operation,provider,secret]=input!.split('\n');
    assert.equal(provider,'openai');
    if(operation==='save'){value=secret;return {status:0,stdout:'ok'};}
    if(operation==='clear'){value='';return {status:0,stdout:'ok'};}
    return {status:0,stdout:value?'found\n'+value:'absent'};
  });
  const signal=new AbortController().signal;
  const key='fixture-private-!"\\key';
  await store.save('openai',key,signal);
  assert.equal(await store.lookup('openai',signal),key);
  assert.ok(calls.every(c=>JSON.stringify(c.args)===JSON.stringify(calls[0].args)));
  assert.doesNotMatch(JSON.stringify(calls[0].args),/fixture-private/);
  assert.equal(calls[0].input,'save\nopenai\n'+key);
  const script=Buffer.from(calls[0].args.at(-1)!,'base64').toString('utf16le');
  assert.match(script,/CredWriteW/);assert.match(script,/Console.In.ReadToEnd/);
  await assert.rejects(store.save('openai','a'.repeat(PORTABLE_SECRET_LIMIT+1),signal),/2560/);
  await assert.rejects(store.save('openai\nclear','key',signal),/Proveedor/);
  await store.clear('openai',signal);await store.clear('openai',signal);
  await assert.rejects(store.lookup('openai',signal),/Almacén seguro/);
  const failed=windowsCredentialStore(async()=>({status:1,stdout:key}));
  await assert.rejects(failed.lookup('openai',signal),e=>!String(e).includes(key));
});
test('macOS adapter pins login keychain, uses encoded bounded pipe, checks write and delete',async()=>{
  const calls:{args:readonly string[];input?:string}[]=[];
  const path='/Users/fixture/Library/Keychains/login keychain-db';
  let stored='',ignoreWrite=false,ignoreDelete=false;
  const store=macKeychainStore(async(args,input)=>{
    calls.push({args,input});
    if(args[0]==='login-keychain')return {status:0,stdout:'    "'+path+'"\n'};
    if(args[0]==='-i'){
      if(!ignoreWrite)stored=/ -w (yg1_[A-Za-z0-9_-]+) "/.exec(input!)![1];
      return {status:0,stdout:''};
    }
    assert.equal(args.at(-1),path);
    if(args[0]==='delete-generic-password'){if(!ignoreDelete)stored='';return {status:0,stdout:''};}
    return {status:stored?0:44,stdout:args.includes('-w')?stored+'\n':''};
  });
  const signal=new AbortController().signal,key='fixture-!"\\;private';
  await store.save('openai',key,signal);assert.equal(await store.lookup('openai',signal),key);
  assert.doesNotMatch(JSON.stringify(calls.map(c=>c.args)),/fixture-!/);
  assert.equal(calls.find(c=>c.args[0]==='-i')?.input?.split('\n').length,2);
  assert.ok(calls.find(c=>c.args[0]==='-i')?.input?.endsWith(' "'+path+'"\n'));
  assert.doesNotMatch(calls.find(c=>c.args[0]==='-i')!.input!,/fixture-!/);
  await store.save('openai','a'.repeat(PORTABLE_SECRET_LIMIT),signal);
  assert.equal((await store.lookup('openai',signal)).length,PORTABLE_SECRET_LIMIT);
  ignoreWrite=true;
  await assert.rejects(store.save('openai','different',signal),/Almacén seguro/);
  ignoreDelete=true;
  await assert.rejects(store.clear('openai',signal),/Almacén seguro/);
  ignoreDelete=false;await store.clear('openai',signal);
  await assert.rejects(store.lookup('openai',signal),/Almacén seguro/);
  await assert.rejects(store.save('openai','bad\ncommand',signal),/2560/);
  const bad=macKeychainStore(async()=>({status:0,stdout:'"/unsafe"\n"second"'}));
  await assert.rejects(bad.save('openai','secret',signal),/Almacén seguro/);
  const unsafePath=macKeychainStore(async()=>({status:0,stdout:'"/Users/test/unsafe\\\\path"\n'}));
  await assert.rejects(unsafePath.save('openai','secret',signal),/Almacén seguro/);
});
test('native adapters reject cancellation and unsupported hosts without reading secrets',async()=>{
  const controller=new AbortController();controller.abort();
  for(const store of [macKeychainStore(async()=>assert.fail('no call')),windowsCredentialStore(async()=>assert.fail('no call'))]){
    await assert.rejects(store.lookup('openai',controller.signal),/Almacén seguro/);
  }
});
