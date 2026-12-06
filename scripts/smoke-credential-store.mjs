// Deliberate native integration smoke. Synthetic keys only; never reads a
// user's configured providers or invokes a model. macOS uses a disposable
// keychain, not the login keychain; the adapter's login path query is stubbed
// to point at that file, all credential operations are real.
import {randomUUID} from 'node:crypto';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {nativeCredentialStore,macKeychainStore,nativeTool} from '../dist/configuration/credential-store.js';

const signal=new AbortController().signal;
const provider='gear-ci-'+randomUUID(),other=provider+'-other';
const first='synthetic-'+randomUUID()+'-!"\\;',second='synthetic-'+randomUUID();
const third='synthetic-other-'+randomUUID();
let store,cleanup=async()=>{},stage='prepare backend';
const ensure=(ok,message)=>{if(!ok)throw Error(message);};
const absent=async(name)=>{let missing=false;try{await store.lookup(name,signal);}catch{missing=true;}ensure(missing,'Credential should not be present');};
try{
  if(process.platform==='darwin'){
    const dir=mkdtempSync(join(tmpdir(),'gear-keychain-')),path=join(dir,'fixture.keychain-db'),password='synthetic-ci-keychain';
    stage='prepare disposable Keychain';
    const run=nativeTool('/usr/bin/security','/',{PATH:'/usr/bin:/bin',LANG:'C',HOME:process.env.HOME});
    cleanup=async()=>{try{await run(['delete-keychain',path],undefined,signal);}finally{rmSync(dir,{recursive:true,force:true});}};
    for(const args of [['create-keychain','-p',password,path],['unlock-keychain','-p',password,path]])
      ensure((await run(args,undefined,signal)).status===0,'Could not prepare temporary keychain');
    store=macKeychainStore((args,input,s)=>args[0]==='login-keychain'?Promise.resolve({status:0,stdout:'"'+path+'"\n'}):run(args,input,s));
  }else store=nativeCredentialStore();
  ensure(!!store,'Native store unavailable');
  stage='initial save and lookup';
  await store.save(provider,first,signal);
  ensure(await store.lookup(provider,signal)===first,'Native lookup mismatch');
  stage='separate provider';
  await absent(other);
  await store.save(other,third,signal);
  ensure(await store.lookup(provider,signal)===first,'Other save changed original credential');
  stage='replace and reopen';
  await store.save(provider,second,signal);
  if(process.platform!=='darwin')store=nativeCredentialStore();
  ensure(!!store,'Native store unavailable after reopening');
  ensure(await store.lookup(provider,signal)===second,'Native replace mismatch');
  ensure(await store.lookup(other,signal)===third,'Other credential changed');
  stage='remove and isolate';
  await store.clear(provider,signal);await absent(provider);
  ensure(await store.lookup(other,signal)===third,'Delete affected other provider');
  await store.clear(other,signal);await absent(other);
  console.log('Native credential round-trip OK: '+store.backend);
}catch{
  // Never expose raw assertion diffs, native error messages or credential bytes.
  console.error('Native credential round-trip failed at: '+stage+'. Check OS credential service availability and adapter.');
  process.exitCode=1;
}finally{
  if(store)for(const name of [provider,other])try{await store.clear(name,signal);}catch{/* absence or blocked store; ephemeral runner */}
  try{await cleanup();}catch{console.error('Native credential smoke cleanup failed.');process.exitCode=1;}
}
