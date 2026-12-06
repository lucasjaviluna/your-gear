import {realpathSync} from 'node:fs';
import {readConfigSnapshot} from '../configuration/file.ts';
import { isRecord } from '../connectors/policy.ts';

export type RagDevConfig=Readonly<{origin:string;cwd:string;syntheticOnly:true}>;
/** Only literal IPv4 loopback, fixed development API, no arbitrary hosts, paths or credentials. */
export function validDevOrigin(value:unknown):value is string{
  if(typeof value!=='string')return false;
  const match=/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(value);
  return !!match&&match[0]===value&&Number(match[1])<=65535;
}
export function readRagDevConfig(cwd:string,agentDir:string):RagDevConfig|undefined{
  let raw:string|null;
  try{raw=readConfigSnapshot(agentDir,'rag.json').raw;}
  catch{throw new Error('No se pudo leer rag.json.');}
  if(raw===null)return undefined;
  let value:unknown;
  try{value=JSON.parse(raw);}catch{throw new Error('rag.json inválido.');}
  if(!isRecord(value)||Object.keys(value).length!==1||!isRecord(value.workspaces))throw new Error('rag.json inválido.');
  const root=realpathSync(cwd);
  if(!Object.hasOwn(value.workspaces,root))return undefined;
  const row=value.workspaces[root];
  if(!isRecord(row)||Object.keys(row).length!==3||row.provider!=='rag-platform-dev'||row.syntheticOnly!==true||!validDevOrigin(row.origin))
    throw new Error('Registro RAG de laboratorio inválido.');
  return Object.freeze({origin:row.origin,cwd:root,syntheticOnly:true});
}
