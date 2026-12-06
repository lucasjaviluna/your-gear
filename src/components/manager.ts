import {lstatSync,realpathSync,type Stats} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {directory} from '../configuration/file.ts';
import {resolveMemoryCapability} from '../connectors/capabilities.ts';
import {ytkCatalog} from './catalog.ts';

type Presence='absent'|'present-unverified'|'invalid'|'unsupported';
type Selection='none'|'managed-candidate'|'external'|'uninspected';
type Location={cwd:string;agentDir:string;platform?:string;arch?:string};
function stat(path:string):Stats|undefined{
  try{return lstatSync(path);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error;}
}
function safeBinary(s:Stats){
  return s.isFile()&&s.nlink===1&&(typeof process.getuid!=='function'||s.uid===process.getuid())&&
    (process.platform==='win32'||((s.mode&0o022)===0&&(s.mode&0o100)!==0));
}

/** Offline inventory only. Never downloads, creates directories, reads the
 * executable, probes a process, scans PATH, or authorizes a connector. */
export function inspectYtkComponent(location:Location){
  const catalog=ytkCatalog(location.platform,location.arch);
  let managed:Presence=catalog.target?'absent':'unsupported';
  let managedCanonical:string|undefined;
  if(catalog.target)try{
    if(!isAbsolute(location.agentDir))throw new Error('Invalid user directory');
    const root=join(location.agentDir,'components'),component=join(root,'ytk-memory'),version=join(component,catalog.version);
    if(directory(location.agentDir,true)&&directory(root,true)&&directory(component,true)&&directory(version,true)){
      const binary=join(version,catalog.target.binary),s=stat(binary);
      if(s){
        managed=safeBinary(s)?'present-unverified':'invalid';
        if(managed==='present-unverified')managedCanonical=realpathSync(binary);
      }
    }
  }catch{managed='invalid';}
  // Shared policy/preflight prevents reading the workspace registry when disabled.
  const memory=resolveMemoryCapability(location,'optional');
  let selection:Selection='uninspected';
  if(memory.resolution.status==='not-configured')selection='none';
  if(memory.config)selection=managedCanonical===memory.config.command?'managed-candidate':'external';
  return {
    catalog,managed,selection,registration:memory.resolution.status,
    observedVersion:null,health:'not-checked' as const,
    authorization:'approval-required' as const,
    checked:'filesystem-metadata-only' as const,
  };
}
