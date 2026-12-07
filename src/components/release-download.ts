import {request} from 'node:https';
import {ytkCatalog} from './catalog.ts';
import {MAX_RELEASE_BYTES,MAX_MANIFEST_BYTES,verifyYtkReleaseMetadata,verifyYtkRelease,type ReleaseTrust} from './release-verifier.ts';

const timeoutMs=120_000,maxRedirects=3;
const fail=()=>new Error('Descarga YTK no válida o interrumpida. Revisá conexión y origen del release.');
type HopResult={kind:'redirect';location:string}|{kind:'body';body:Uint8Array};
export type ReleaseHop=(url:URL,maxBytes:number,signal:AbortSignal)=>Promise<HopResult>;
const redirectHosts=new Set(['release-assets.githubusercontent.com','objects.githubusercontent.com']);
function allowedRedirect(raw:string){
  if(raw.length>8192||/[\x00-\x20\x7f]/.test(raw))throw fail();
  let url:URL;
  try{url=new URL(raw);}catch{throw fail();}
  if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||!redirectHosts.has(url.hostname)||
    url.pathname==='/'||url.pathname.includes('\\'))throw fail();
  return url;
}

/** Direct HTTPS, no proxy agent, shell, credentials, automatic redirects or decoding.
 * Reject incomplete/oversized bodies even when Content-Length is absent. */
export const httpsReleaseHop:ReleaseHop=(url,maxBytes,signal)=>new Promise((resolve,reject)=>{
  const bad=()=>reject(fail());
  if(signal.aborted){bad();return;}
  const req=request(url,{method:'GET',agent:false,signal,rejectUnauthorized:true,
    headers:{accept:'application/octet-stream','accept-encoding':'identity','user-agent':'your-gear-release'}},res=>{
    res.on('error',bad);res.on('aborted',bad);
    if([301,302,303,307,308].includes(res.statusCode??0)){
      const location=res.headers.location;
      res.destroy();
      if(typeof location!=='string'){bad();return;}
      resolve({kind:'redirect',location});return;
    }
    const declared=res.headers['content-length'];
    if(res.statusCode!==200||res.headers['content-encoding']||res.headers['content-range']||
      (declared!==undefined&&(!/^[0-9]+$/.test(declared)||Number(declared)>maxBytes||Number(declared)<1))){
      bad();res.destroy();return;
    }
    const chunks:Buffer[]=[];let bytes=0;
    res.on('data',(chunk:Buffer)=>{
      bytes+=chunk.length;
      if(bytes>maxBytes){bad();res.destroy();req.destroy();return;}
      chunks.push(chunk);
    });
    res.on('end',()=>{
      if(signal.aborted||!res.complete||!bytes||(declared!==undefined&&bytes!==Number(declared))){bad();return;}
      resolve({kind:'body',body:Buffer.concat(chunks,bytes)});
    });
  });
  req.on('error',bad);req.end();
});

async function asset(url:URL,maxBytes:number,signal:AbortSignal,hop:ReleaseHop){
  for(let n=0;n<=maxRedirects;n++){
    if(signal.aborted)throw fail();
    let result:HopResult;
    try{result=await hop(url,maxBytes,signal);}catch{throw fail();}
    if(signal.aborted)throw fail();
    if(result.kind==='body'){
      if(!result.body.length||result.body.length>maxBytes)throw fail();
      return Buffer.from(result.body);
    }
    if(n===maxRedirects)throw fail();
    url=allowedRedirect(result.location);
  }
  throw fail();
}
type Phase='metadata'|'archive'|'verified';
/** Internal transport cut only. Callers must establish independent trust and
 * explicitly authorize network access; no public install path uses this yet.
 * A verified download does not authorize extraction, execution or activation. */
type DownloadOptions={
  trust:ReleaseTrust|undefined;platform?:string;arch?:string;version?:string;signal?:AbortSignal;
  onPhase?:(phase:Phase)=>void;
};
async function loadReleaseMetadata(options:DownloadOptions,hop:ReleaseHop){
  const platform=options.platform??process.platform,arch=options.arch??process.arch;
  const catalog=ytkCatalog(platform,arch,options.version),target=catalog.target;
  if(!target)throw new Error('Plataforma YTK no soportada por el catálogo.');
  const fingerprint=options.trust?.publicKeySha256;
  if(typeof fingerprint!=='string'||!/^[a-f0-9]{64}$/.test(fingerprint))throw new Error('Falta una raíz de confianza YTK independiente.');
  const trust={publicKeySha256:fingerprint};
  const signal=AbortSignal.any([options.signal??new AbortController().signal,AbortSignal.timeout(timeoutMs)]);
  const base='https://github.com/'+catalog.repository+'/releases/download/v'+catalog.version+'/'+target.asset;
  const get=(suffix:string,max:number)=>asset(new URL(base+suffix),max,signal,hop);
  const phase=(value:Phase)=>{if(signal.aborted)throw fail();try{options.onPhase?.(value);}catch{/* observation only */}if(signal.aborted)throw fail();};
  phase('metadata');
  const metadata={
    manifest:await get('.manifest.json',MAX_MANIFEST_BYTES),
    signature:await get('.sig',129),
    publicKey:await get('.pub',65),
    checksum:await get('.sha256',512),
  };
  const verification=verifyYtkReleaseMetadata(metadata,trust,platform,arch,catalog.version);
  return {metadata,verification,get,phase,trust,platform,arch,version:catalog.version};
}
/** Check availability of the signed metadata of an already approved version.
 * Does not request the archive, certify its availability or authorize install. */
export async function checkVerifiedYtkReleaseMetadata(options:DownloadOptions,hop:ReleaseHop=httpsReleaseHop){
  return (await loadReleaseMetadata(options,hop)).verification;
}
export async function downloadVerifiedYtkRelease(options:DownloadOptions,hop:ReleaseHop=httpsReleaseHop){
  const {metadata,get,phase,trust,platform,arch,version}=await loadReleaseMetadata(options,hop);
  phase('archive');
  const archive=await get('',MAX_RELEASE_BYTES);
  const verification=verifyYtkRelease({...metadata,archive},trust,platform,arch,version);
  phase('verified');
  return {archive,verification};
}
