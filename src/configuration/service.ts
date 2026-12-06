import {readConfigSnapshot} from '../developer/preferences.ts';
import {GearFailure} from '../reliability/failure.ts';
import {parseRuntimeFile,resolveRuntimePreferences,type RuntimeFile} from './runtime-settings.ts';

/** Only the trusted user directory can set runtime preferences. */
export function readRuntimePreferences(agentDir:string):RuntimeFile{
  try{
    const snapshot=readConfigSnapshot(agentDir,'runtime.json');
    return snapshot.raw===null?{schema:1,values:{}}:parseRuntimeFile(snapshot.raw);
  }catch(error){
    if(error instanceof GearFailure)throw error;
    throw new GearFailure('invalid-configuration','runtime.json de usuario ilegible o inseguro. Revisá la configuración.');
  }
}
export function resolveRuntime(agentDir:string,env:NodeJS.ProcessEnv){
  return resolveRuntimePreferences(readRuntimePreferences(agentDir).values,env);
}
