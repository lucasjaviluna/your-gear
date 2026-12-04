import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer, type RequestListener } from 'node:http';
import { mkdirSync,mkdtempSync,realpathSync,rmSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validDevOrigin } from '../src/rag/config.ts';
import { parseChunks,type DocumentChunk } from '../src/rag/provider.ts';
import { createRagDevProvider } from '../src/rag/dev-http.ts';
import { documentsForPlanning,parseRagArgs,assertDocumentScope,assertDocumentSnapshot } from '../src/rag/context.ts';
import { resolveCapability,parseCapabilityCheck } from '../src/connectors/capabilities.ts';
import { listConnectors } from '../src/connectors/registry.ts';
import { probeCapability } from '../src/connectors/probe.ts';
import { createWorkflowJournal,inspectWorkflow } from '../src/workflow-journal.ts';

const guid=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function row(n:number,content='HTTP retry policy',document=10):DocumentChunk{
  return {chunkId:guid(n),documentId:guid(document),versionId:guid(20),sectionId:guid(30),title:'Technical reference',
    content,sourceUri:'synthetic://handbook',sourceLocator:'section 1'};
}
function fixture(t:{after:(fn:()=>void)=>void}){
  const root=mkdtempSync(join(tmpdir(),'gear-rag-')),cwd=join(root,'workspace'),agentDir=join(root,'user');
  mkdirSync(cwd);mkdirSync(agentDir);
  const policy=(enabled:boolean)=>writeFileSync(join(agentDir,'connectors.json'),JSON.stringify({schema:1,rag:enabled}));
  const register=(origin='http://127.0.0.1:5080')=>writeFileSync(join(agentDir,'rag.json'),JSON.stringify({workspaces:{[realpathSync(cwd)]:{provider:'rag-platform-dev',origin,syntheticOnly:true}}}));
  register();
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  return {cwd,agentDir,policy,register,signal:new AbortController().signal,maxBytes:6000};
}
async function serve(t:{after:(fn:()=>Promise<void>)=>void},handler:RequestListener){
  const server=createServer(handler);
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  const address=server.address();
  if(!address||typeof address==='string')throw new Error('No test port.');
  t.after(()=>new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();}));
  return 'http://127.0.0.1:'+address.port;
}
function json(res:Parameters<RequestListener>[1],value:unknown){
  res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(value));
}
test('RAG is denied by default, registered only for canonical workspace and never enables via local files',t=>{
  const f=fixture(t),selection=parseCapabilityCheck(['rag']);
  assert.equal(listConnectors(f.cwd,f.agentDir).rag.status,'disabled');
  assert.equal(resolveCapability(f,selection).status,'disabled');
  f.policy(true);
  assert.equal(resolveCapability(f,selection).scope,'synthetic-document-lab');
  assert.equal(resolveCapability(f,selection).status,'configured');
  const other=join(f.cwd,'other');mkdirSync(other);
  assert.equal(resolveCapability({...f,cwd:other},selection).status,'not-configured');
  f.register('https://example.org:443');assert.equal(resolveCapability(f,selection).status,'invalid-registration');
  for(const bad of ['http://localhost:5080','http://127.0.0.1:0','http://127.0.0.1:65536','http://127.0.0.1:5080/','http://127.0.0.1:5080\n','http://user@127.0.0.1:5080','http://127.0.0.1:5080?q=secret','http://127.0.0.2:5080'])assert.equal(validDevOrigin(bad),false,bad);
  assert.equal(validDevOrigin('http://127.0.0.1:80'),true);
});
test('document response must match actual ChunkEvidence contract',()=>{
  assert.deepEqual(parseChunks([row(1)]),[row(1)]);
  for(const bad of [[row(1),row(1)],[{...row(1),documentId:'other'}],[{...row(1),extra:true}],[{...row(1),sourceLocator:undefined}],Array.from({length:101},(_,i)=>row(i+1))])
    assert.throws(()=>parseChunks(bad),/documental|Chunk/);
  assert.deepEqual(parseRagArgs(['--rag-dev','retry','--context','a.ts']),{query:'retry',rest:['--context','a.ts']});
  for(const query of ['','--context','x'.repeat(501),'x\n'])assert.throws(()=>parseRagArgs(['--rag-dev',query]),/consulta/);
});
test('HTTP adapter uses exact GET, no query or auth, supports empty list and probe after approval',async t=>{
  const f=fixture(t);f.policy(true);
  const requests:string[]=[];
  const origin=await serve(t,(req,res)=>{
    requests.push(req.method+' '+req.url);assert.equal(req.headers.authorization,undefined);
    json(res,[]);
  });
  f.register(origin);
  const selection=parseCapabilityCheck(['rag']);
  const ports={interactive:true,signal:f.signal,approve:async()=>false};
  assert.equal((await probeCapability(f,selection,ports)).status,'denied');
  assert.deepEqual(requests,[]);
  assert.equal((await probeCapability(f,selection,{...ports,approve:async()=>true})).status,'available');
  assert.deepEqual(await createRagDevProvider({origin,cwd:f.cwd,syntheticOnly:true}).list(f.signal),[]);
  assert.deepEqual(requests,['GET /dev/chunks','GET /dev/chunks']);
});
test('HTTP adapter rejects redirects, invalid content type, oversized stream and cancellation',async t=>{
  let mode='redirect',redirected=false;
  const origin=await serve(t,(req,res)=>{
    if(req.url==='/other'){redirected=true;json(res,[]);return;}
    if(mode==='redirect'){res.writeHead(302,{location:'/other'});res.end();}
    else if(mode==='type'){res.writeHead(200,{'content-type':'text/html'});res.end('private');}
    else if(mode==='oversized'){res.writeHead(200,{'content-type':'application/json'});res.end('x'.repeat(1024*1024+1));}
    else {res.writeHead(200,{'content-type':'application/json'});res.write('[');}
  });
  const provider=createRagDevProvider({origin,cwd:tmpdir(),syntheticOnly:true});
  for(const next of ['redirect','type','oversized']){mode=next;await assert.rejects(provider.list(new AbortController().signal));}
  assert.equal(redirected,false);
  mode='cancel';const c=new AbortController(),pending=provider.list(c.signal);c.abort();
  await assert.rejects(pending);
});
test('two gates, local ranking, provenance, exact budget and no HTTP until approval',async t=>{
  const f=fixture(t);f.policy(true);
  let calls=0,gates=0;
  const origin=await serve(t,(req,res)=>{calls++;assert.equal(req.url,'/dev/chunks');
    json(res,[row(1,'unrelated cache'),row(2),row(3),row(4,'HTTP retry policy with details',11),row(5,'HTTP '+'x'.repeat(2500))]);});
  f.register(origin);
  const result=await documentsForPlanning('HTTP retry',{...f,maxBytes:1200,ask:async description=>{
    if(++gates===1){assert.equal(calls,0);assert.match(description,/solo datos sintéticos/);}
    else {assert.equal(calls,1);assert.match(description,/documentId/);assert.doesNotMatch(description,/unrelated cache/);}
    return 's';
  }});
  assert.equal(gates,2);
  if(result.status!=='approved')assert.fail('expected approved');
  assert.deepEqual(result.snapshot.entries.map(r=>r.chunkId),[guid(2),guid(4)]);
  assert.ok(result.snapshot.bytes<=1200);assert.ok(Object.isFrozen(result.snapshot.entries[0]));
  assertDocumentSnapshot(result.snapshot);assertDocumentScope(f,result.snapshot);
  f.register('http://127.0.0.1:5081');
  assert.throws(()=>assertDocumentScope(f,result.snapshot),/registro RAG cambió/);
});
test('denied, changed, empty, unavailable and cancelled do not disclose',async t=>{
  const f=fixture(t);f.policy(true);
  let reads=0;
  const createProvider=()=>({list:async()=>{reads++;return [row(1)];}});
  assert.deepEqual(await documentsForPlanning('retry',{...f,createProvider,ask:async()=> 'n'}),{status:'rejected'});
  assert.equal(reads,0);
  assert.deepEqual(await documentsForPlanning('retry',{...f,createProvider,ask:async()=>{f.policy(false);return 's';}}),{status:'unavailable'});
  assert.equal(reads,0);
  f.policy(true);
  let gates=0;
  assert.deepEqual(await documentsForPlanning('retry',{...f,createProvider,ask:async()=>++gates===1?'s':'n'}),{status:'rejected'});
  assert.equal(gates,2);
  assert.deepEqual(await documentsForPlanning('notmatched',{...f,createProvider,ask:async()=> 's'}),{status:'empty'});
  assert.deepEqual(await documentsForPlanning('retry',{...f,maxBytes:0,createProvider,ask:async()=>assert.fail('no gate')}),{status:'empty'});
  assert.deepEqual(await documentsForPlanning('retry',{...f,createProvider:()=>({list:async()=>{throw Error('PRIVATE');}}),ask:async()=> 's'}),{status:'unavailable'});
  const controller=new AbortController();
  await assert.rejects(documentsForPlanning('retry',{...f,signal:controller.signal,createProvider,ask:async()=>{controller.abort();return 's';}}),/cancelada/);
});
test('journal stores only documentary metadata at context review',t=>{
  const f=fixture(t),journal=createWorkflowJournal(f.cwd,f.agentDir);
  const event={kind:'document-recall' as const,status:'approved' as const,count:1,bytes:300,digest:'a'.repeat(64),registrationDigest:'b'.repeat(64)};
  try{
    assert.throws(()=>journal.record(event));
    journal.transition('classifying');journal.transition('route-review');journal.transition('context-review');
    assert.throws(()=>journal.record({...event,count:4}));
    journal.record(event);
    assert.ok(inspectWorkflow(f.cwd,f.agentDir,journal.id).events.some(e=>'metadata' in e&&e.metadata.kind==='document-recall'));
  }finally{journal.close();}
});
