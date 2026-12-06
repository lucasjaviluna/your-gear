import { readFileSync, lstatSync, realpathSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { validateCases, observeCase, evaluationReport, routes } from './classifier-evaluation.ts';

const args=process.argv.slice(2);
let cli=fileURLToPath(new URL('../dist/cli.js',import.meta.url)),json=false,explicit=false;
for(let i=0;i<args.length;i++){
  if(args[i]==='--json'&&!json){json=true;continue;}
  if(args[i]==='--cli'&&!explicit&&isAbsolute(args[i+1]??'')){cli=args[++i];explicit=true;continue;}
  throw new Error('Uso: node scripts/eval-classifier.mjs [--cli RUTA_ABSOLUTA_DIST_CLI_JS] [--json]');
}
if(!/\.js$/i.test(cli)||!lstatSync(cli).isFile())throw new Error('Indicá una entrada JS existente de un paquete Your Gear confiable.');
cli=realpathSync(cli);
const manifest=JSON.parse(readFileSync(join(dirname(cli),'..','package.json'),'utf8'));
if(manifest.name!=='your-gear'||typeof manifest.version!=='string'||!/^[0-9]+\.[0-9]+\.[0-9]+(?:-[A-Za-z0-9.-]+)?$/.test(manifest.version))
  throw new Error('La entrada no corresponde al layout esperado de Your Gear.');
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const fixture=readFileSync(new URL('../test/fixtures/classifier-eval.json',import.meta.url));
const cases=validateCases(JSON.parse(fixture.toString('utf8')));
if(cases.length!==28||routes.some(route=>cases.filter(c=>c.expected===route).length!==7))
  throw new Error('La evaluación ampliada requiere exactamente 28 casos balanceados.');
const candidate={version:manifest.version,entrySha256:sha256(readFileSync(cli)),fixtureSha256:sha256(fixture),
  nodeVersion:process.versions.node,platform:process.platform,arch:process.arch};
const outcomes=[];
const notify=message=>json?console.error(message):console.log(message);
notify('Evaluación con modelo real: consume uso del proveedor configurado. Casos: '+cases.length);
const cwd=mkdtempSync(join(tmpdir(),'gear-classifier-eval-'));
try{
  for(const item of cases){
    if(sha256(readFileSync(cli))!==candidate.entrySha256)throw new Error('La entrada del ejecutable cambió durante la evaluación.');
    const start=performance.now();
    const result=spawnSync(process.execPath,[cli,'--analyze-only','--',item.request],{
      cwd,encoding:'utf8',timeout:120000,maxBuffer:1024*1024,
    });
    const observed=observeCase(item,{status:result.status,stdout:result.stdout??'',stderr:result.stderr??'',error:result.error},Math.round(performance.now()-start));
    outcomes.push(observed);
    notify(item.id+': '+(observed.actual===null?'ERROR':observed.actual===item.expected?'OK':'REVISAR')+
      ' (esperado '+item.expected+', obtenido '+(observed.actual??'sin clasificación verificable')+')');
  }
  if(sha256(readFileSync(cli))!==candidate.entrySha256)throw new Error('La entrada del ejecutable cambió durante la evaluación.');
  const report=evaluationReport(cases,outcomes,candidate);
  console.log(JSON.stringify(report,null,2));
  if(report.status!=='passed')process.exitCode=1;
}finally{rmSync(cwd,{recursive:true,force:true});}
