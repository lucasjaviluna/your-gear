import { readFileSync, statSync } from 'node:fs';
import { readPlanningEvaluation, comparePlanning } from '../src/context-evaluation.ts';

function read(path,maxBytes){
  const info=statSync(path);
  if(!info.isFile()||info.size>maxBytes)throw new Error('Archivo de evaluación no permitido o demasiado grande.');
  const content=readFileSync(path,'utf8');
  if(Buffer.byteLength(content)>maxBytes)throw new Error('Archivo de evaluación demasiado grande.');
  return content;
}
try{
  const args=process.argv.slice(2);
  if(args.length!==3)throw new Error('Uso: npm run eval:context -- baseline.json recall.json rubric.json');
  const baseline=readPlanningEvaluation(read(args[0],2*1024*1024));
  const recall=readPlanningEvaluation(read(args[1],2*1024*1024));
  const rubric=JSON.parse(read(args[2],8192));
  console.log(JSON.stringify(comparePlanning(baseline,recall,rubric),null,2));
}catch(error){
  // Avoid printing invalid JSON fragments or private filesystem paths.
  console.error('Evaluación no válida. Revisá formato, rúbrica y comparabilidad según docs/milestones/milestone-7.md.');
  process.exitCode=1;
}
