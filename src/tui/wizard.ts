import type {DoctorReport} from '../developer/doctor.ts';
import {safeLabel} from '../developer/preferences.ts';
export type WizardStep='welcome'|'auth'|'model'|'review'|'finish';
export type WizardState={step:WizardStep;index:number;manual:boolean;providerEditing?:boolean;authChoice?:'pi-subscription'|'api-key';model?:string;error?:string;menuIndex?:number;};
export function wizardChoices(report?:DoctorReport){
  return [{label:'Automático (catálogo al ejecutar)',value:undefined},...(report?.availableModels??[]).filter(id=>safeLabel(id)).map(id=>({label:id,value:id}))];
}
export function wizardSetupArgs(model?:string):string[]{
  if(model!==undefined&&!safeLabel(model))throw new Error('Identificador de modelo inválido.');
  return model===undefined?['setup','--automatic']:['setup','--model',model];
}
