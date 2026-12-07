import {closeSync,constants,fstatSync,lstatSync,mkdirSync,openSync,readSync,type Stats} from 'node:fs';
import {join} from 'node:path';

export const MAX_BYTES=32*1024;
export type ConfigurationFile='config.json'|'connectors.json'|'runtime.json'|'authentication.json'|'memory.json'|'mcp.json'|'rag.json';
export type PreferenceFile=Extract<ConfigurationFile,'config.json'|'connectors.json'|'runtime.json'|'authentication.json'>;
const REGISTRY_MAX_BYTES=256*1024;
export type Snapshot={raw:string|null;dev?:number;ino?:number};
export const fail=()=>new Error('Configuración local insegura, ilegible o modificada. Revisá el archivo antes de continuar.');
function stat(path:string):Stats|undefined{
  try{return lstatSync(path);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw fail();}
}
const owned=(s:Stats)=>typeof process.getuid!=='function'||s.uid===process.getuid();
export function directory(path:string,user:boolean,create=false):Stats|undefined{
  let s=stat(path);
  if(!s&&create){try{mkdirSync(path,{mode:0o700});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw fail();}s=stat(path);}
  if(s&&(!s.isDirectory()||(user&&(!owned(s)||(process.platform!=='win32'&&(s.mode&0o022)!==0)))))throw fail();
  return s;
}
export function readConfigSnapshot(dir:string,name:ConfigurationFile,user=true):Snapshot{
  const maxBytes=name==='memory.json'||name==='mcp.json'||name==='rag.json'?REGISTRY_MAX_BYTES:MAX_BYTES;
  if(!directory(dir,user))return {raw:null};
  const path=join(dir,name),before=stat(path);
  if(!before)return {raw:null};
  if(!before.isFile()||before.nlink!==1||before.size>maxBytes||(user&&(!owned(before)||(process.platform!=='win32'&&(before.mode&0o022)!==0))))throw fail();
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const opened=fstatSync(fd);
    if(!opened.isFile()||opened.nlink!==1||opened.dev!==before.dev||opened.ino!==before.ino||opened.size>maxBytes||(user&&(!owned(opened)||(process.platform!=='win32'&&(opened.mode&0o022)!==0))))throw fail();
    const buffer=Buffer.alloc(maxBytes+1);let used=0;
    while(used<buffer.length){const n=readSync(fd,buffer,used,buffer.length-used,null);if(!n)break;used+=n;}
    const after=fstatSync(fd);
    if(used>maxBytes||used!==opened.size||after.size!==opened.size||after.mtimeMs!==opened.mtimeMs||after.nlink!==1)throw fail();
    return {raw:new TextDecoder('utf-8',{fatal:true}).decode(buffer.subarray(0,used)),dev:opened.dev,ino:opened.ino};
  }catch{throw fail();}finally{closeSync(fd);}
}
