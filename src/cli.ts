#!/usr/bin/env node
import {stdin,stdout,stderr} from 'node:process';
import {createInterface} from 'node:readline/promises';
import {terminalText} from './terminal-safety.ts';
import {requestApproval} from './approval.ts';
import {runApplication} from './application.ts';
import {GearFailure} from './reliability/failure.ts';
import type {ApplicationPorts} from './application-ports.ts';

export function cliPorts():ApplicationPorts{
  return {
    inputTTY:!!stdin.isTTY,outputTTY:!!stdout.isTTY,diagnosticTTY:!!stderr.isTTY,
    output:text=>{stdout.write(stdout.isTTY?terminalText(text):text);},diagnostic:text=>{stderr.write(stderr.isTTY?terminalText(text):text);},
    approve:requestApproval,
    ask:async(description,signal,cancel)=>{
      const rl=createInterface({input:stdin,output:stderr});
      const onInterrupt=()=>{cancel();rl.close();};rl.on('SIGINT',onInterrupt);
      let onClose=()=>{};
      const closed=new Promise<string>(resolve=>{onClose=()=>resolve('');rl.once('close',onClose);});
      try{return await Promise.race([rl.question(terminalText(description),{signal}),closed]);}
      catch{return '';}
      finally{rl.off('SIGINT',onInterrupt);rl.off('close',onClose);rl.close();}
    },
    askSetup:async(description,signal,cancel)=>{
      const rl=createInterface({input:stdin,output:stderr});
      const interrupt=()=>{cancel();rl.close();};rl.on('SIGINT',interrupt);
      let close=()=>{};
      const ended=new Promise<never>((_,reject)=>{close=()=>reject(new Error('Setup interrumpido.'));rl.once('close',close);});
      try{return await Promise.race([rl.question(terminalText(description),{signal}),ended]);}
      finally{rl.off('SIGINT',interrupt);rl.off('close',close);rl.close();}
    },
  };
}
async function main(){
  const args=process.argv.slice(2);
  if(args[0]==='tui'||args.length===0&&stdin.isTTY&&stdout.isTTY&&stderr.isTTY){
    const {runTui}=await import('./tui/terminal.ts');
    process.exitCode=await runTui(args.slice(1));
    return;
  }
  const controller=new AbortController();
  const onSigint=()=>controller.abort(new GearFailure('cancelled','La ejecución fue cancelada.'));
  process.on('SIGINT',onSigint);
  try{process.exitCode=(await runApplication(args,cliPorts(),controller)).exitCode;}
  finally{process.off('SIGINT',onSigint);}
}
main().catch(()=>{stderr.write('Your Gear: no se pudo completar la invocación. Revisá el entorno o el estado del workspace.\n');process.exitCode=1;});
