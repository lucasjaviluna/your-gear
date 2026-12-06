import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {managedApiKey,secretServiceStore,nativeCredentialStore} from '../src/configuration/credential-store.ts';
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
  assert.equal(nativeCredentialStore('win32'),undefined);
  assert.equal(nativeCredentialStore('darwin'),undefined);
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
