import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, opendirSync, readSync, renameSync, rmdirSync, unlinkSync, writeSync } from 'node:fs';
import type {Stats} from 'node:fs';
import {join} from 'node:path';
import {uuid,type TelemetryEvent} from './events.ts';
import {inspectTelemetry,parseTelemetryEvent,MAX_EVENT_BYTES} from './trace.ts';

export const MAX_STORED_RUNS=64;
export const MAX_RUN_BYTES=128*1024;
export const MAX_RUN_EVENTS=300;
const DAY=86400000;
const fail=()=>new Error('Almacenamiento de telemetría no disponible o inseguro.');
const fileName=/^([a-f0-9-]{36})\.(jsonl|open\.jsonl)$/;
type Limits=Readonly<{maxRuns:number;retentionDays:number}>;
export function readStorageLimits(env:NodeJS.ProcessEnv):Limits{
  const read=(raw:string|undefined,fallback:number,max:number)=>{
    if(raw===undefined)return fallback;
    if(raw!==raw.trim()||!/^[1-9][0-9]{0,2}$/.test(raw)||Number(raw)>max)throw new Error('Límites de almacenamiento de telemetría inválidos.');
    return Number(raw);
  };
  return Object.freeze({maxRuns:read(env.YOUR_GEAR_TELEMETRY_MAX_RUNS,64,64),retentionDays:read(env.YOUR_GEAR_TELEMETRY_RETENTION_DAYS,30,365)});
}
export function parseDays(value:string,max=365):number{
  if(value!==value.trim()||!/^[1-9][0-9]{0,2}$/.test(value)||Number(value)>max)throw new Error('Días de telemetría inválidos (1–365).');
  return Number(value);
}
function check(signal?:AbortSignal){if(signal?.aborted)throw new Error('La lectura de telemetría fue cancelada.');}
function missing(error:unknown){return (error as NodeJS.ErrnoException)?.code==='ENOENT';}
function stat(path:string){try{return lstatSync(path);}catch(error){if(missing(error))return undefined;throw fail();}}
function owner(s:Stats){
  return typeof process.getuid!=='function'||s.uid===process.getuid();
}
function directory(path:string,create:boolean,privateDir:boolean):boolean{
  let s=stat(path);
  if(!s&&create){
    try{mkdirSync(path,{mode:0o700});}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw fail();}
    s=stat(path);
  }
  if(!s)return false;
  if(!s.isDirectory()||!owner(s)||(privateDir&&process.platform!=='win32'&&(s.mode&0o077)!==0))throw fail();
  return true;
}
function root(agentDir:string,create:boolean):string|undefined{
  if(!directory(agentDir,create,false))return undefined;
  const path=join(agentDir,'telemetry');
  return directory(path,create,true)?path:undefined;
}
function withLock<T>(dir:string,action:()=>T):T{
  const lock=join(dir,'.allocation-lock');
  try{mkdirSync(lock,{mode:0o700});}catch{throw fail();}
  try{return action();}finally{try{rmdirSync(lock);}catch{/* never remove a lock recursively */}}
}
type Entry={name:string;runId:string;state:'finalized'|'pending';bytes:number;modifiedMs:number;dev:number;ino:number;safe:boolean};
function scan(dir:string):Entry[]{
  if(!directory(dir,false,true))throw fail();
  const entries:Entry[]=[];
  // A bounded read of managed entries. Unexpected managed names are not opened.
  const handle=opendirSync(dir);let scanned=0;
  try{for(let item=handle.readSync();item;item=handle.readSync()){
    if(++scanned>256)throw fail();
    const name=item.name;
    const match=fileName.exec(name);
    if(!match||match[0]!==name||!uuid(match[1]))continue;
    if(entries.length>=MAX_STORED_RUNS)throw fail();
    const s=stat(join(dir,name));
    if(!s)continue;
    entries.push({name,runId:match[1],state:match[2]==='jsonl'?'finalized':'pending',bytes:s.size,modifiedMs:s.mtimeMs,dev:s.dev,ino:s.ino,
      safe:s.isFile()&&s.nlink===1&&owner(s)&&(process.platform==='win32'||(s.mode&0o077)===0)&&s.size<=MAX_RUN_BYTES});
  }
  }finally{handle.closeSync();}
  return entries.sort((a,b)=>b.modifiedMs-a.modifiedMs||a.name.localeCompare(b.name));
}
function same(entry:Entry,path:string){
  const s=stat(path);
  return !!s&&s.isFile()&&s.nlink===1&&owner(s)&&s.dev===entry.dev&&s.ino===entry.ino&&(process.platform==='win32'||(s.mode&0o077)===0);
}
function removeExpired(dir:string,days:number,now:number){
  let removed=0;
  for(const e of scan(dir)){
    if(e.state!=='finalized'||!e.safe||e.modifiedMs>now-days*DAY)continue;
    const path=join(dir,e.name);
    if(!same(e,path))throw fail();
    unlinkSync(path);removed++;
  }
  return removed;
}
/** No implicit eviction of active/crashed files. Short allocation lock serializes
 * creation and retention, never the model or the whole invocation. */
export function pruneTelemetry(agentDir:string,days:number,now=Date.now()){
  if(!Number.isInteger(days)||days<1||days>365||!Number.isFinite(now))throw fail();
  const dir=root(agentDir,false);
  if(!dir)return {removed:0,pending:0};
  return withLock(dir,()=>({removed:removeExpired(dir,days,now),pending:scan(dir).filter(e=>e.state==='pending').length}));
}
export function createTelemetryStorage(agentDir:string,limits:Limits,warn:()=>void){
  let fd:number|undefined,dir:string|undefined,path:string|undefined,runId:string|undefined,bytes=0,seq=0,stopped=false,failed=false;
  let identity:{dev:number;ino:number}|undefined;
  const stop=()=>{
    if(fd!==undefined){try{closeSync(fd);}catch{/* incomplete */}fd=undefined;}
    stopped=true;
  };
  const failure=()=>{stop();if(!failed){failed=true;try{warn();}catch{/* observation only */}}};
  return {
    append(raw:TelemetryEvent){
      if(stopped)return;
      try{
        const e=parseTelemetryEvent(raw);
        if(seq===0){
          if(e.kind!=='invocation-start'||e.seq!==1)throw fail();
          if(!Number.isInteger(limits.maxRuns)||limits.maxRuns<1||limits.maxRuns>MAX_STORED_RUNS||!Number.isInteger(limits.retentionDays)||limits.retentionDays<1||limits.retentionDays>365)throw fail();
          dir=root(agentDir,true)!;
          const directoryPath=dir;
          runId=e.runId;path=join(directoryPath,runId+'.open.jsonl');
          const created=withLock(directoryPath,()=>{
            removeExpired(directoryPath,limits.retentionDays,Date.now());
            const entries=scan(directoryPath);
            if(entries.length>=limits.maxRuns||entries.some(x=>!x.safe||x.runId===runId))throw fail();
            return openSync(path!,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|(constants.O_NOFOLLOW??0),0o600);
          });
          fd=created;
          const s=fstatSync(fd);identity={dev:s.dev,ino:s.ino};
        }
        if(fd===undefined||!dir||!path||!identity||e.runId!==runId||e.seq!==seq+1)throw fail();
        const line=JSON.stringify(e);
        if(Buffer.byteLength(line)>MAX_EVENT_BYTES||seq>=MAX_RUN_EVENTS)throw fail();
        const data=Buffer.from(line+'\n');
        if(bytes+data.length>MAX_RUN_BYTES)throw fail();
        const current=fstatSync(fd);
        if(!current.isFile()||current.nlink!==1||current.size!==bytes||!owner(current)||!directory(dir,false,true))throw fail();
        let written=0;
        while(written<data.length){const n=writeSync(fd,data,written,data.length-written);if(n<=0)throw fail();written+=n;}
        bytes+=written;seq++;
        if(e.kind==='invocation-end'){
          fsyncSync(fd);stop();
          const finalPath=join(dir,runId+'.jsonl');
          withLock(dir,()=>{
            const s=stat(path!);
            if(!s||!s.isFile()||s.nlink!==1||s.dev!==identity!.dev||s.ino!==identity!.ino||stat(finalPath))throw fail();
            renameSync(path!,finalPath);
          });
        }
      }catch{failure();}
    },
    close(){stop();},
  };
}
function readEntry(dir:string,e:Entry,signal?:AbortSignal):string{
  check(signal);
  const path=join(dir,e.name);
  if(!e.safe||!same(e,path))throw fail();
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NONBLOCK??0)|(constants.O_NOFOLLOW??0));
  try{
    const s=fstatSync(fd);
    if(!s.isFile()||s.nlink!==1||s.dev!==e.dev||s.ino!==e.ino||s.size>MAX_RUN_BYTES||!owner(s)||(process.platform!=='win32'&&(s.mode&0o077)!==0))throw fail();
    // Snapshot at the observed length; an active append is not chased.
    const buffer=Buffer.alloc(s.size);let used=0;
    while(used<buffer.length){check(signal);const n=readSync(fd,buffer,used,buffer.length-used,null);if(!n)throw fail();used+=n;}
    const after=fstatSync(fd);
    if(after.dev!==s.dev||after.ino!==s.ino||after.size<s.size||after.nlink!==1)throw fail();
    const text=new TextDecoder('utf-8',{fatal:true}).decode(buffer);
    if(!text.endsWith('\n'))throw fail();
    const lines=text.trimEnd().split('\n');
    if(lines.length>MAX_RUN_EVENTS)throw fail();
    const events=lines.map(line=>{
      if(Buffer.byteLength(line)>MAX_EVENT_BYTES)throw fail();
      const event=parseTelemetryEvent(JSON.parse(line));
      if(event.runId!==e.runId)throw fail();
      return event;
    });
    return events.map(event=>JSON.stringify(event)).join('\n');
  }finally{closeSync(fd);}
}
export type HistoryOptions={days?:number;runId?:string;signal?:AbortSignal;now?:number};
export function readTelemetryHistory(agentDir:string,options:HistoryOptions={}){
  const {days,runId,signal,now=Date.now()}=options;
  if(!Number.isFinite(now))throw fail();
  if(days!==undefined&&(!Number.isInteger(days)||days<1||days>365))throw fail();
  if(runId!==undefined&&!uuid(runId))throw new Error('ID de telemetría inválido.');
  check(signal);
  const dir=root(agentDir,false);
  const entries=dir?scan(dir).filter(e=>(days===undefined||e.modifiedMs>=now-days*DAY)&&(!runId||e.runId===runId)):[];
  const files:{runId:string;state:Entry['state'];bytes:number;modifiedAt:string;readable:boolean}[]=[];
  const parts:string[]=[];
  for(const entry of entries){
    check(signal);
    let readable=false;
    try{parts.push(readEntry(dir!,entry,signal));readable=true;}catch{check(signal);}
    files.push({runId:entry.runId,state:entry.state,bytes:entry.bytes,modifiedAt:new Date(entry.modifiedMs).toISOString(),readable});
  }
  // 64 * 128 KiB and 64 * 300 events remain inside inspector bounds.
  const report=parts.length?inspectTelemetry(parts.join('\n'),signal):null;
  return {schema:1 as const,windowDays:days??null,files,unreadable:files.filter(e=>!e.readable).length,pending:files.filter(e=>e.state==='pending').length,report};
}
export type TelemetryHistory=ReturnType<typeof readTelemetryHistory>;
