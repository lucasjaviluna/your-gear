import type {AuthMode} from '../config.ts';
export type SelectedModel=Readonly<{provider:string;modelId:string;authMode:AuthMode}>;
export type AttemptUsage=Readonly<{reportedTokens:number;unknownUsage:number;messages:number}>;
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const count=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const label=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max&&/^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/.test(v)&&!v.includes('://')&&!/[\r\n]/.test(v);
export function parseSelectedModel(value:unknown):SelectedModel|undefined{
  if(!record(value)||Object.keys(value).length!==3||!label(value.provider,64)||!label(value.modelId,128)||
    (value.authMode!=='pi-subscription'&&value.authMode!=='api-key'))return undefined;
  return Object.freeze({provider:value.provider,modelId:value.modelId,authMode:value.authMode});
}
export function selectedModelIdentity(model:{provider:string;id:string},authMode:AuthMode):SelectedModel|undefined{
  return parseSelectedModel({provider:model.provider,modelId:model.id,authMode});
}
export function parseAttemptUsage(value:unknown):AttemptUsage|undefined{
  if(!record(value)||Object.keys(value).length!==3||!count(value.reportedTokens)||!count(value.unknownUsage)||!count(value.messages)||
    value.unknownUsage>Math.max(1,value.messages)||
    (value.messages===0&&(value.unknownUsage!==1||value.reportedTokens!==0))||
    (value.unknownUsage>=value.messages&&value.reportedTokens!==0))return undefined;
  return Object.freeze({reportedTokens:value.reportedTokens,unknownUsage:value.unknownUsage,messages:value.messages});
}
