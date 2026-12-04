import { GearFailure } from './reliability/failure.ts';

export const MAX_LOCAL_CONTEXT_BYTES=24000;
export const MAX_RECALL_CONTEXT_BYTES=6000;
export const MAX_TOTAL_CONTEXT_BYTES=30000;
export type ContextPolicy=Readonly<{totalBytes:number;includeDefaults:boolean}>;
export const DEFAULT_CONTEXT_POLICY:ContextPolicy=Object.freeze({totalBytes:MAX_TOTAL_CONTEXT_BYTES,includeDefaults:true});
export function validateContextPolicy(policy:ContextPolicy):void{
  if(!Number.isSafeInteger(policy.totalBytes)||policy.totalBytes<2||policy.totalBytes>MAX_TOTAL_CONTEXT_BYTES||typeof policy.includeDefaults!=='boolean')
    throw new GearFailure('invalid-configuration','Presupuesto de contexto inválido: 2 a 30000 bytes JSON.');
}
export function parseContextPolicyArgs(args:readonly string[]){
  let totalBytes=MAX_TOTAL_CONTEXT_BYTES,includeDefaults=true,i=0,seenBudget=false,seenOnly=false;
  while(args[i]==='--context-budget'||args[i]==='--context-only'){
    if(args[i]==='--context-only'){
      if(seenOnly)throw new GearFailure('invalid-configuration','--context-only duplicado.');
      seenOnly=true;includeDefaults=false;i++;
    }else{
      const value=args[i+1];
      if(seenBudget||!value||!/^[1-9][0-9]{0,4}$/.test(value))throw new GearFailure('invalid-configuration','--context-budget requiere un entero de 2 a 30000 bytes.');
      seenBudget=true;totalBytes=Number(value);i+=2;
    }
  }
  const policy=Object.freeze({totalBytes,includeDefaults});validateContextPolicy(policy);
  return {policy,rest:args.slice(i),explicit:seenBudget||seenOnly};
}
export function localBudget(policy:ContextPolicy){
  validateContextPolicy(policy);return Math.min(MAX_LOCAL_CONTEXT_BYTES,policy.totalBytes);
}
export function recallBudget(policy:ContextPolicy,localBytes:number){
  validateContextPolicy(policy);
  if(!Number.isSafeInteger(localBytes)||localBytes<2||localBytes>localBudget(policy))
    throw new Error('Contexto local fuera de presupuesto.');
  return Math.min(MAX_RECALL_CONTEXT_BYTES,policy.totalBytes-localBytes);
}
