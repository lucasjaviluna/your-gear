import {gunzipSync,inflateRawSync} from 'node:zlib';
import {MAX_RELEASE_BYTES} from './release-verifier.ts';
import {ytkCatalog} from './catalog.ts';

const MAX_BINARY=64*1024*1024;
const fail=()=>new Error('Archivo YTK no admitido: se requiere un único binario regular del target esperado.');
const zero=(b:Buffer)=>b.every(x=>x===0);
const exactName=(b:Buffer,name:string)=>b.equals(Buffer.from(name,'ascii'));
function octal(b:Buffer){
  const s=b.toString('ascii').replace(/[\0 ]+$/,'').trimStart();
  if(!/^[0-7]+$/.test(s))throw fail();
  const n=parseInt(s,8);if(!Number.isSafeInteger(n))throw fail();return n;
}
function tarBinary(archive:Buffer,name:string){
  const data=gunzipSync(archive,{maxOutputLength:MAX_BINARY+2048});
  if(data.length<1536||data.length%512)throw fail();
  const h=data.subarray(0,512),expected=Buffer.alloc(100);expected.write(name,'ascii');
  if(!h.subarray(0,100).equals(expected)||h[156]!==0x30||
    !h.subarray(257,265).equals(Buffer.from('ustar\0'+'00'))||!zero(h.subarray(157,257))||!zero(h.subarray(345,512)))throw fail();
  const checksum=octal(h.subarray(148,156));
  let sum=0;for(let i=0;i<512;i++)sum+=i>=148&&i<156?32:h[i];
  const size=octal(h.subarray(124,136)),mode=octal(h.subarray(100,108));
  if(sum!==checksum||!size||size>MAX_BINARY||(mode&~0o777)!==0)throw fail();
  const end=512+Math.ceil(size/512)*512;
  if(data.length!==end+1024||!zero(data.subarray(512+size)))throw fail();
  return Buffer.from(data.subarray(512,512+size));
}
const crcTable=Uint32Array.from({length:256},(_,i)=>{
  let c=i;for(let j=0;j<8;j++)c=(c&1)?(0xedb88320^(c>>>1)):(c>>>1);return c>>>0;
});
function crc32(b:Buffer){let c=0xffffffff;for(const x of b)c=crcTable[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function extra(b:Buffer){
  // Go archive/zip emits only the extended modification timestamp for this producer.
  if(b.length!==0&&(b.length!==9||b.readUInt16LE(0)!==0x5455||b.readUInt16LE(2)!==5||b[4]!==1))throw fail();
}
function zipBinary(b:Buffer,name:string){
  if(b.length<98)throw fail();
  const u16=(i:number)=>b.readUInt16LE(i),u32=(i:number)=>b.readUInt32LE(i);
  const e=b.length-22;
  if(u32(e)!==0x06054b50||u16(e+4)||u16(e+6)||u16(e+8)!==1||u16(e+10)!==1||u16(e+20))throw fail();
  const c=u32(e+16),cs=u32(e+12);
  if(c<30||cs<46||c+cs!==e||u32(c)!==0x02014b50||u32(0)!==0x04034b50)throw fail();
  const flags=u16(c+8),method=u16(c+10),crc=u32(c+16),compressed=u32(c+20),size=u32(c+24);
  const nl=u16(c+28),xl=u16(c+30),cl=u16(c+32),attr=u32(c+38),host=u16(c+4)>>>8;
  const mode=attr>>>16;
  if(flags!==8||method!==8||!size||size>MAX_BINARY||!compressed||compressed>MAX_RELEASE_BYTES||
    nl!==name.length||cl||u16(c+34)||u32(c+42)||c+46+nl+xl!==e||
    (host!==0&&host!==3)||(attr&0x18)!==0||(host===3&&(mode&0xf000)!==0x8000)||
    !exactName(b.subarray(c+46,c+46+nl),name))throw fail();
  const localName=u16(26),localExtra=u16(28),start=30+localName+localExtra;
  if(u16(6)!==flags||u16(8)!==method||u32(14)||u32(18)||u32(22)||localName!==nl||
    start+compressed+16!==c||!exactName(b.subarray(30,30+localName),name))throw fail();
  extra(b.subarray(30+localName,start));extra(b.subarray(c+46+nl,e));
  const d=start+compressed;
  if(u32(d)!==0x08074b50||u32(d+4)!==crc||u32(d+8)!==compressed||u32(d+12)!==size)throw fail();
  const data=inflateRawSync(b.subarray(start,d),{maxOutputLength:size});
  if(data.length!==size||crc32(data)!==crc)throw fail();
  return data;
}
/** Intentionally not a general archive extractor. No archive-controlled path or
 * file metadata is ever used for filesystem operations. */
export function extractYtkBinary(archive:Uint8Array,platform:string=process.platform,arch:string=process.arch){
  const target=ytkCatalog(platform,arch).target;
  if(!target||!archive.length||archive.length>MAX_RELEASE_BYTES)throw fail();
  try{return platform==='win32'?zipBinary(Buffer.from(archive),target.binary):tarBinary(Buffer.from(archive),target.binary);}
  catch{throw fail();}
}
