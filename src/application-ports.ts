import type {TelemetryEvent} from './telemetry/events.ts';
import type {GateSpec,Presentation} from './presentation.ts';
import type {RequestStatus} from './request.ts';

export type ApplicationResult=Readonly<{exitCode:number;requestStatus?:RequestStatus;cleanupUncertain:boolean;cleanupFailed:boolean}>;
export type ApplicationEvent=
  | Readonly<{kind:'text';channel:'output'|'diagnostic';text:string}>
  | Readonly<{kind:'observation';event:TelemetryEvent}>
  | Readonly<{kind:'agent-text';role:'executor';text:string}>
  | Readonly<{kind:'presentation';data:Presentation}>
  | Readonly<{kind:'settled';result:ApplicationResult}>;
export type ApplicationPorts={
  inputTTY:boolean;outputTTY:boolean;diagnosticTTY:boolean;
  output:(text:string)=>void;
  diagnostic:(text:string)=>void;
  approve:(description:string,signal:AbortSignal,cancel:()=>void,spec?:GateSpec)=>Promise<boolean>;
  ask:(description:string,signal:AbortSignal,cancel:()=>void,spec?:GateSpec)=>Promise<string>;
  askSetup:(description:string,signal:AbortSignal,cancel:()=>void,spec?:GateSpec)=>Promise<string>;
  askSecret?:(description:string,signal:AbortSignal,cancel:()=>void)=>Promise<string>;
  observe?:(event:ApplicationEvent)=>void;
};
export function observeApplication(observer:ApplicationPorts['observe'],event:ApplicationEvent){
  try{observer?.(Object.freeze(event));}catch{/* no authority in the observer */}
}
