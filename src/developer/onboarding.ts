import {readConfigSnapshot} from '../configuration/file.ts';
import {settingsFrom} from './preferences.ts';

/** Presence of valid user preferences is not proof of login or readiness.
 * Never inspect credentials or create files just to decide whether to offer setup. */
export function onboardingState(agentDir:string):'new'|'configured'|'invalid'{
  try{
    const snapshot=readConfigSnapshot(agentDir,'config.json');
    if(snapshot.raw===null)return 'new';
    settingsFrom(snapshot);
    return 'configured';
  }catch{return 'invalid';}
}
