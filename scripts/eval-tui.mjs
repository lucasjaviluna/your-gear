// Synthetic, reproducible layout benchmark. No credentials, model, disk persistence,
// remote calls or claims about real terminal latency.
import {performance} from 'node:perf_hooks';
import {TuiSession,parseLaunch} from '../dist/tui/session.js';
import {renderShell} from '../dist/tui/layout.js';
import {visibleWidth} from '@earendil-works/pi-tui';
const done={exitCode:0,cleanupFailed:false,cleanupUncertain:false};
const session=new TuiSession(parseLaunch([]),async(_args,ports)=>{
  for(let i=0;i<100;i++)ports.observe({kind:'text',channel:'output',text:'Fixture '+i+' — resultado de análisis con Unicode 中 🙂 y texto de prueba.\n'});
  return done;
});
await session.submit('Synthetic fixture');
const options={title:'YOUR GEAR',workspace:'fixture',inputLine:'> ',color:false};
const timings=[];
const startCPU=process.cpuUsage(),startMem=process.memoryUsage(),start=performance.now();
for(let i=0;i<200;i++){
  const [columns,rows]=i%2?[120,30]:[60,16];
  const t=performance.now(),frame=renderShell(session,columns,rows,options);
  timings.push(performance.now()-t);
  if(frame.lines.length>rows||frame.lines.some(line=>visibleWidth(line)>columns))throw Error('Layout overflow');
}
const cpu=process.cpuUsage(startCPU),memory=process.memoryUsage();
timings.sort((a,b)=>a-b);
const percentile=p=>timings[Math.min(timings.length-1,Math.floor(p*timings.length))];
console.log(JSON.stringify({schema:1,kind:'synthetic-layout-only',node:process.versions.node,platform:process.platform,arch:process.arch,
  frames:timings.length,elapsedMs:Math.round(performance.now()-start),p50Ms:percentile(.5),p95Ms:percentile(.95),
  cpuUserMs:cpu.user/1000,cpuSystemMs:cpu.system/1000,rssDeltaBytes:memory.rss-startMem.rss,heapDeltaBytes:memory.heapUsed-startMem.heapUsed},null,2));
