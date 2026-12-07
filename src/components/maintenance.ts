import {createHash} from 'node:crypto';
import {closeSync,constants,fstatSync,lstatSync,openSync,readSync,type Stats} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {directory} from '../configuration/file.ts';
import {ytkCatalog} from './catalog.ts';
import {MAX_RELEASE_BYTES} from './release-verifier.ts';

type State='not-applicable'|'missing-receipt'|'invalid'|'drift'|'matches-untrusted-receipt';
type Location={agentDir:string;platform?:string;arch?:string};
const hex=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const fail=()=>new Error('Invalid managed component');
function stat(path:string):Stats|undefined{
  try{return lstatSync(path);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
}
const same=(a:Stats,b:Stats)=>a.dev===b.dev&&a.ino===b.ino&&a.size===b.size&&a.mtimeMs===b.mtimeMs&&a.ctimeMs===b.ctimeMs;
const safe=(s:Stats,max:number)=>s.isFile()&&s.nlink===1&&s.size>0&&s.size<=max&&
  (typeof process.getuid!=='function'||s.uid===process.getuid())&&(process.platform==='win32'||(s.mode&0o022)===0);
/** Read only regular, bounded files; compare identity before/after. No file
 * content or digest is returned to Doctor. This is not an independent pin. */
function readChecked(path:string,max:number,consume:(chunk:Buffer)=>void){
  const before=lstatSync(path);
  if(!safe(before,max))throw fail();
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const opened=fstatSync(fd);
    if(!safe(opened,max)||!same(before,opened))throw fail();
    const buffer=Buffer.alloc(Math.min(65536,max));let used=0;
    while(used<opened.size){
      const n=readSync(fd,buffer,0,Math.min(buffer.length,opened.size-used),null);
      if(!n)throw fail();
      consume(buffer.subarray(0,n));used+=n;
    }
    const after=fstatSync(fd),current=lstatSync(path);
    if(!safe(after,max)||!safe(current,max)||!same(opened,after)||!same(opened,current))throw fail();
  }finally{closeSync(fd);}
}
/** Offline maintenance inspection of the exact managed candidate only.
 * A receipt is local mutable metadata, never a source of trust or permission.
 * No DB/registry reads, external binary inspection, network or writes. */
export function inspectYtkMaintenance(location:Location,managed:string,version?:string){
  const report=(receipt:State)=>({receipt,trust:'not-established' as const,
    updates:'not-checked' as const,mutationAllowed:false as const});
  const catalog=ytkCatalog(location.platform,location.arch,version),target=catalog.target;
  if(!target||managed==='absent'||managed==='unsupported')return report('not-applicable');
  if(managed!=='present-unverified'||!isAbsolute(location.agentDir))return report('invalid');
  try{
    const root=join(location.agentDir,'components'),component=join(root,'ytk-memory'),slot=join(component,catalog.version);
    const paths=[location.agentDir,root,component,slot];
    const dirs=paths.map(p=>{const s=directory(p,true);if(!s)throw fail();return s;});
    const receipt=join(slot,'installation.json'),binary=join(slot,target.binary);
    if(!stat(receipt))return report('missing-receipt');
    const chunks:Buffer[]=[];
    readChecked(receipt,4096,chunk=>chunks.push(Buffer.from(chunk)));
    const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
    if(!value||typeof value!=='object'||Array.isArray(value))throw fail();
    const v=value as Record<string,unknown>;
    const keys=['schema','version','platform','arch','binary','binarySha256','archiveSha256','publicKeySha256'];
    if(Object.keys(v).length!==keys.length||!keys.every(k=>Object.hasOwn(v,k))||
      v.schema!==1||v.version!==catalog.version||v.platform!==target.platform||v.arch!==target.arch||
      v.binary!==target.binary||!hex(v.binarySha256)||!hex(v.archiveSha256)||!hex(v.publicKeySha256))throw fail();
    const hash=createHash('sha256');
    readChecked(binary,MAX_RELEASE_BYTES,chunk=>{hash.update(chunk);});
    if(!paths.every((p,i)=>{const s=directory(p,true);return !!s&&same(s,dirs[i]);}))throw fail();
    return report(hash.digest('hex')===v.binarySha256?'matches-untrusted-receipt':'drift');
  }catch{return report('invalid');}
}
