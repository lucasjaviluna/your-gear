import {readFileSync,lstatSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {template,evaluate} from './readiness-evidence.mjs';
const root=fileURLToPath(new URL('../',import.meta.url));
try{
  const commit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8',timeout:5000}).trim();
  const version=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version;
  const [mode,path,...rest]=process.argv.slice(2);
  if(rest.length)throw Error('args');
  if(mode==='--template'&&!path)console.log(JSON.stringify(template(commit,version),null,2));
  else if(mode==='--check'&&path){
    if(execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8',timeout:5000,maxBuffer:1024*1024}).trim())throw Error('dirty');
    const s=lstatSync(path);if(!s.isFile()||s.nlink!==1||s.size>32768)throw Error('file');
    const raw=readFileSync(path,'utf8');if(Buffer.byteLength(raw)>32768)throw Error('size');
    const result=evaluate(JSON.parse(raw),commit,version);
    console.log(JSON.stringify(result,null,2));if(result.status==='hold')process.exitCode=2;
  }else throw Error('args');
}catch{console.error('Readiness check invalid: use --template or --check EVIDENCE.json from a clean candidate checkout. Keep evidence outside the repository.');process.exitCode=1;}
