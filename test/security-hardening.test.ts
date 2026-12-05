import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtempSync,mkdirSync,linkSync,symlinkSync,writeFileSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {collectContext} from '../src/context-engine.ts';
import {authorizeTool,decideTool} from '../src/policy.ts';
import {terminalText} from '../src/terminal-safety.ts';
import {redactError} from '../src/response-output.ts';
import {createSessionManager} from '../src/sessions.ts';

function fixture(t:{after:(fn:()=>void)=>void}){
  const root=mkdtempSync(join(tmpdir(),'your-gear-security-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const cwd=join(root,'repo');mkdirSync(cwd);return {root,cwd};
}
test('rutas ambiguas, internas y hardlinks se deniegan sin abrir su contenido',t=>{
  const {root,cwd}=fixture(t);
  writeFileSync(join(root,'outside.txt'),'synthetic-secret');
  linkSync(join(root,'outside.txt'),join(cwd,'alias.txt'));
  mkdirSync(join(cwd,'folder'));symlinkSync(join(cwd,'folder'),join(cwd,'junction'),'junction');
  for(const path of ['alias.txt','junction/file.txt','@.env','~/.env','foo/../safe.txt','file.txt ','foo/.env.local','folder','file\u001b.txt']){
    assert.equal(decideTool({cwd,toolName:'read',input:{path}}).type,'deny',path);
  }
  for(const toolName of ['write','edit']){
    assert.equal(decideTool({cwd,toolName,input:{path:'alias.txt',content:'new',oldText:'x',newText:'y'}}).type,'deny');
  }
  assert.equal(readFileSync(join(root,'outside.txt'),'utf8'),'synthetic-secret');
});
test('cambiar el destino durante aprobación invalida el grant',async t=>{
  const {cwd}=fixture(t);const path=join(cwd,'target.txt');
  const call={cwd,toolName:'write',input:{path:'target.txt',content:'proposed'}};
  writeFileSync(path,'old');
  const result=await authorizeTool(call,async()=>{writeFileSync(path,'changed by another process');return true;});
  assert.equal(result?.block,true);
  assert.equal(readFileSync(path,'utf8'),'changed by another process');
});
test('crear el archivo durante el gate o mutar argumentos bloquea la escritura',async t=>{
  const {cwd}=fixture(t);
  const call={cwd,toolName:'write',input:{path:'new.txt',content:'proposed'}};
  assert.equal((await authorizeTool(call,async()=>{writeFileSync(join(cwd,'new.txt'),'other');return true;}))?.block,true);
  assert.equal((await authorizeTool(call,async()=>{call.input.content='different';return true;}))?.block,true);
});
test('escape visible de controles terminales y redacción de secretos JSON sintéticos',()=>{
  assert.equal(terminalText('ok\n\t\x1b]52;c;Zm9v\x07\u202e'), 'ok\n\t\\u001b]52;c;Zm9v\\u0007\\u202e');
  const diagnostic=redactError('{"password":"synthetic with spaces","api_key":"fake-key"} \x1b[31m');
  assert.doesNotMatch(diagnostic,/synthetic with spaces|fake-key|\x1b/);
});
test('sesiones persistentes rechazan directorios enlazados',async t=>{
  const {root,cwd}=fixture(t);const agent=join(root,'agent'),outside=join(root,'outside');
  mkdirSync(agent);mkdirSync(outside);symlinkSync(outside,join(agent,'sessions'),'junction');
  await assert.rejects(createSessionManager(cwd,agent,'persist'),/directorio de sesiones/);
  await assert.rejects(createSessionManager(cwd,agent,'continue'),/directorio de sesiones/);
});
test('continuar no abre archivos de sesión con hardlink',async t=>{
  const {root,cwd}=fixture(t);const agent=join(root,'agent');
  const session=await createSessionManager(cwd,agent,'persist');
  session.appendMessage({role:'user',content:'synthetic',timestamp:Date.now()});
  linkSync(session.getSessionFile()!,join(root,'alias.jsonl'));
  await assert.rejects(createSessionManager(cwd,agent,'continue'),/sesión más reciente está dañada/);
});

test('trusted workspace root with tilde permits relative and absolute file paths, including context',async t=>{
  const {root}=fixture(t);
  // Reproduce Windows temp paths even when the runner uses long directory names.
  const cwd=join(root,'trusted~1');mkdirSync(cwd);
  mkdirSync(join(cwd,'src'));
  const absolute=join(cwd,'src','safe.ts');
  writeFileSync(absolute,'export const safe = true;');
  for(const path of ['src/safe.ts',absolute]){
    assert.equal(decideTool({cwd,toolName:'read',input:{path}}).type,'allow',path);
    assert.equal(await authorizeTool({cwd,toolName:'write',input:{path,content:'updated'}},async()=>true),undefined,path);
  }
  assert.equal(collectContext(cwd,['src/safe.ts']).entries[0]?.content,'export const safe = true;');
  assert.equal(decideTool({cwd,toolName:'read',input:{path:join(root,'outside.ts')}}).type,'deny');
  if(process.platform==='win32'){
    const alias=join(cwd,'untrusted~1.txt');writeFileSync(alias,'synthetic');
    for(const path of ['untrusted~1.txt',alias,'src/safe.ts:stream','src/safe.ts.','src/safe.ts ','C:relative.txt','\\\\?\\'+absolute]){
      assert.equal(decideTool({cwd,toolName:'read',input:{path}}).type,'deny',path);
    }
  }
});
