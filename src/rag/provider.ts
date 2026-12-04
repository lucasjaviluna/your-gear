/** Contract of the external documentary provider, independent of agent memory. */
export type DocumentChunk=Readonly<{
  chunkId:string;documentId:string;versionId:string;sectionId:string;
  title:string;content:string;sourceUri:string;sourceLocator:string|null;
}>;
export interface DocumentaryProvider{
  list(signal:AbortSignal):Promise<readonly DocumentChunk[]>;
}
const guid=(value:unknown):value is string=>typeof value==='string'&&value.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)&&!/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(value);
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&!!v.trim()&&Buffer.byteLength(v)<=max;
export function parseChunks(value:unknown):readonly DocumentChunk[]{
  if(!Array.isArray(value)||value.length>100)throw new Error('Respuesta documental inválida.');
  const seen=new Set<string>(),rows:DocumentChunk[]=[];
  for(const v of value){
    if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==8||
      !guid(v.chunkId)||!guid(v.documentId)||!guid(v.versionId)||!guid(v.sectionId)||
      !text(v.title,1024)||!text(v.content,64*1024)||!text(v.sourceUri,4096)||
      !(v.sourceLocator===null||text(v.sourceLocator,2048)))throw new Error('Chunk documental inválido.');
    const id=v.chunkId.toLowerCase();
    if(seen.has(id))throw new Error('Chunk duplicado en respuesta documental.');
    seen.add(id);
    rows.push(Object.freeze({chunkId:id,documentId:v.documentId.toLowerCase(),versionId:v.versionId.toLowerCase(),sectionId:v.sectionId.toLowerCase(),
      title:v.title,content:v.content,sourceUri:v.sourceUri,sourceLocator:v.sourceLocator}));
  }
  return Object.freeze(rows);
}
