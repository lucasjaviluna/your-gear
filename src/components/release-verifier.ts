import {createHash,createPublicKey,verify} from 'node:crypto';
import {ytkCatalog,ytkCandidateVersion} from './catalog.ts';

export const MAX_RELEASE_BYTES=64*1024*1024;
export const MAX_MANIFEST_BYTES=8192;
const hash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const hex=(value:unknown,length:number):value is string=>typeof value==='string'&&value.length===length&&/^[0-9a-f]+$/.test(value);
const spkiPrefix=Buffer.from('302a300506032b6570032100','hex');

type Manifest={
  artifact:string;version:string;goos:string;goarch:string;format:string;
  sha256:string;schemaVersion:string;protocolVersion:string;publicKey:string;
  signature:string;ephemeralSignature:boolean;
};
export type ReleaseBundle={
  archive:Uint8Array;manifest:Uint8Array;signature:Uint8Array;publicKey:Uint8Array;checksum:Uint8Array;
};
export type ReleaseMetadata=Omit<ReleaseBundle,'archive'>;
export type ReleaseTrust={
  /** SHA-256 of raw 32-byte Ed25519 public key, independently pinned by the distributor.
   * Never derive this argument from the release assets or a project configuration. */
  publicKeySha256:string;
};
const fail=()=>new Error('Paquete YTK no verificable: integridad, formato o firma no válidos.');
function strictText(bytes:Uint8Array,max:number){
  if(!bytes.length||bytes.length>max)throw fail();
  try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);}catch{throw fail();}
}
function canonical(m:Manifest,signature:string){
  // Match encoding/json.MarshalIndent of YTK v0.1.13 Manifest struct,
  // including field order, signature field (empty when signing) and final LF.
  // All values have already been constrained to fixed ASCII or lowercase hex.
  return JSON.stringify({
    artifact:m.artifact,version:m.version,goos:m.goos,goarch:m.goarch,format:m.format,
    sha256:m.sha256,schemaVersion:m.schemaVersion,protocolVersion:m.protocolVersion,
    publicKey:m.publicKey,signature,ephemeralSignature:m.ephemeralSignature,
  },null,2)+'\n';
}

/** Pure verification, no network/filesystem/process execution and no side effects.
 * A valid signature is not compatibility approval or permission to install.
 * The production catalog still has no trusted root. */
export function verifyYtkReleaseMetadata(bundle:ReleaseMetadata,trust:ReleaseTrust|undefined,
  platform:string=process.platform,arch:string=process.arch,version:string=ytkCandidateVersion){
  const catalog=ytkCatalog(platform,arch,version),target=catalog.target;
  if(!target)throw new Error('Plataforma YTK no soportada por el catálogo.');
  if(!trust||!hex(trust.publicKeySha256,64))throw new Error('Falta una raíz de confianza YTK independiente.');
  const raw=strictText(bundle.manifest,MAX_MANIFEST_BYTES);
  let m:Manifest;
  try{m=JSON.parse(raw) as Manifest;}catch{throw fail();}
  if(!m||typeof m!=='object'||Array.isArray(m)||
    m.artifact!==target.asset||m.version!==catalog.version||
    m.goos!==(target.platform==='win32'?'windows':target.platform)||
    m.goarch!==(target.arch==='x64'?'amd64':target.arch)||
    m.format!==(target.platform==='win32'?'zip':'tar.gz')||
    m.schemaVersion!=='1'||m.protocolVersion!=='1'||m.ephemeralSignature!==false||
    !hex(m.sha256,64)||!hex(m.publicKey,64)||!hex(m.signature,128))throw fail();
  // Require producer's canonical serialization: no unknown/duplicate fields,
  // alternate representations, trailing bytes or ambiguous parser behavior.
  if(raw!==canonical(m,m.signature))throw fail();
  if(strictText(bundle.publicKey,65)!==m.publicKey+'\n'||
    strictText(bundle.signature,129)!==m.signature+'\n'||
    strictText(bundle.checksum,512)!==m.sha256+'  '+target.asset+'\n')throw fail();
  const publicBytes=Buffer.from(m.publicKey,'hex');
  if(hash(publicBytes)!==trust.publicKeySha256)throw fail();
  const key=createPublicKey({key:Buffer.concat([spkiPrefix,publicBytes]),format:'der',type:'spki'});
  if(!verify(null,Buffer.from(canonical(m,''),'utf8'),key,Buffer.from(m.signature,'hex')))throw fail();
  return {artifact:target.asset,version:catalog.version,sha256:m.sha256,
    publicKeySha256:trust.publicKeySha256,schemaVersion:'1' as const,protocolVersion:'1' as const,
    verification:'signature-valid' as const,installationAllowed:false as const};
}

/** The signed metadata can be checked before requesting a large archive.
 * Only a subsequent digest check verifies the archive itself. */
export function verifyYtkRelease(bundle:ReleaseBundle,trust:ReleaseTrust|undefined,
  platform:string=process.platform,arch:string=process.arch,version:string=ytkCandidateVersion){
  if(!bundle.archive.length||bundle.archive.length>MAX_RELEASE_BYTES)throw fail();
  const metadata=verifyYtkReleaseMetadata(bundle,trust,platform,arch,version);
  if(hash(bundle.archive)!==metadata.sha256)throw fail();
  return {...metadata,verification:'signature-and-digest-valid' as const};
}
