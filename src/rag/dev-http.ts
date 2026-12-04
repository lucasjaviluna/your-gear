import { request } from 'node:http';
import { validDevOrigin,type RagDevConfig } from './config.ts';
import { parseChunks,type DocumentaryProvider } from './provider.ts';

const MAX_BODY=1024*1024;
export function createRagDevProvider(config:RagDevConfig):DocumentaryProvider{
  if(config.syntheticOnly!==true||!validDevOrigin(config.origin))throw new Error('Origen RAG de laboratorio inválido.');
  const port=Number(config.origin.split(':').at(-1));
  return {
    async list(signal){
      const deadline=AbortSignal.any([signal,AbortSignal.timeout(10000)]);
      if(deadline.aborted)throw new Error('Lectura documental cancelada.');
      const body=await new Promise<Buffer>((resolve,reject)=>{
        // No fetch redirects, proxies, credentials, arbitrary URLs or persistent sockets.
        const req=request({hostname:'127.0.0.1',port,path:'/dev/chunks',method:'GET',agent:false,signal:deadline,
          headers:{accept:'application/json'}},res=>{
          const type=res.headers['content-type']??'';
          if(res.statusCode!==200||!/^application\/json(?:\s*;|$)/i.test(type)||res.headers['content-encoding']||
            Number(res.headers['content-length']??0)>MAX_BODY){
            res.destroy();reject(new Error('Respuesta RAG no aceptada.'));return;
          }
          const chunks:Buffer[]=[];let bytes=0;
          res.on('error',reject);
          res.on('aborted',()=>reject(new Error('Respuesta documental interrumpida.')));
          res.on('data',(chunk:Buffer)=>{
            bytes+=chunk.length;
            if(bytes>MAX_BODY){res.destroy();req.destroy();reject(new Error('Respuesta documental demasiado grande.'));return;}
            chunks.push(chunk);
          });
          res.on('end',()=>resolve(Buffer.concat(chunks,bytes)));
        });
        req.on('error',reject);req.end();
      });
      if(deadline.aborted)throw new Error('Lectura documental cancelada.');
      return parseChunks(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body)));
    },
  };
}
