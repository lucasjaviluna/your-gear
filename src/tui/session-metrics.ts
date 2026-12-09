import type {TelemetryEvent} from '../telemetry/events.ts';
import {inspectTelemetry} from '../telemetry/trace.ts';
export const MAX_SESSION_RUNS=16,MAX_SESSION_EVENTS=1024,MAX_SESSION_RUN_BYTES=256*1024;
/** Bounded ephemeral sample; no prompts, persistence, network or execution authority. */
export class SessionMetricsSample{
  private runs:string[]=[];
  private current:string[]=[];
  private bytes=0;
  private overflow=false;
  omitted=0;
  completed=0;
  start(){this.current=[];this.bytes=0;this.overflow=false;}
  observe(event:TelemetryEvent){
    if(this.overflow)return;
    try{
      const line=JSON.stringify(event),bytes=Buffer.byteLength(line)+1;
      if(this.current.length>=MAX_SESSION_EVENTS||this.bytes+bytes>MAX_SESSION_RUN_BYTES){this.overflow=true;this.current=[];return;}
      this.current.push(line);this.bytes+=bytes;
    }catch{this.overflow=true;this.current=[];}
  }
  finish(){
    this.completed++;
    if(this.overflow||!this.current.length)this.omitted++;
    else{
      this.runs.push(this.current.join('\n'));
      if(this.runs.length>MAX_SESSION_RUNS){this.runs.shift();this.omitted++;}
    }
    this.start();
  }
  report(){return inspectTelemetry(this.runs.join('\n'));}
  get retained(){return this.runs.length;}
}
