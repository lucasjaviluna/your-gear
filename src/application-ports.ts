import type {TelemetryEvent} from './telemetry/events.ts';
import type {RequestStatus} from './request.ts';

export type ApplicationResult=Readonly<{exitCode:number;requestStatus?:RequestStatus;cleanupUncertain:boolean;cleanupFailed:boolean}>;
export type ApplicationEvent=
  | Readonly<{kind:'text';channel:'output'|'diagnostic';text:string}>
  | Readonly<{kind:'observation';event:TelemetryEvent}>
  | Readonly<{kind:'settled';result:ApplicationResult}>;
export type ApplicationPorts={
  inputTTY:boolean;outputTTY:boolean;diagnosticTTY:boolean;
  output:(text:string)=>void;
  diagnostic:(text:string)=>void;
  approve:(description:string,signal:AbortSignal,cancel:()=>void)=>Promise<boolean>;
  ask:(description:string,signal:AbortSignal,cancel:()=>void)=>Promise<string>;
  askSetup:(description:string,signal:AbortSignal,cancel:()=>void)=>Promise<string>;
  observe?:(event:ApplicationEvent)=>void;
};
export function observeApplication(observer:ApplicationPorts['observe'],event:ApplicationEvent){
  try{observer?.(Object.freeze(event));}catch{/* no authority in the observer */}
}
