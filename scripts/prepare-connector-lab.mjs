import { mkdirSync, mkdtempSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';

const arg=process.argv[2];
if(process.argv.length>3 || (arg && (!isAbsolute(arg)||!statSync(arg).isFile())))
  throw new Error('Uso: node scripts/prepare-connector-lab.mjs [RUTA_ABSOLUTA_YTK]');
const command=arg?realpathSync(arg):undefined;
const root=realpathSync(mkdtempSync(join(tmpdir(),'gear-connector-lab-')));
const cwd=join(root,'workspace'),home=join(root,'home'),agent=join(home,'.your-gear');
mkdirSync(cwd);mkdirSync(agent,{recursive:true});
const server=join(root,'server.cjs'),marker=join(root,'events.jsonl');
writeFileSync(server,`
const fs=require('node:fs');
const rl=require('node:readline').createInterface({input:process.stdin});
const [mode,marker]=process.argv.slice(2);
const record=event=>fs.appendFileSync(marker,JSON.stringify({mode,event})+'\\n');
record('started');
if(mode==='broken')process.exit(2);
rl.on('line',line=>{
  const req=JSON.parse(line);
  if(req.method==='tools/call')record('tool-called');
  if(req.id===undefined)return;
  let result={};
  if(req.method==='initialize')result={protocolVersion:req.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'gear-lab',version:'1.0.0'}};
  if(req.method==='tools/list')result={tools:[{name:'search',description:'fixture',inputSchema:{type:'object'}}]};
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:req.id,result})+'\\n');
});
`);
const registry={};
for(const name of ['healthy','missing','broken'])registry[name]={command:process.execPath,args:[server,name,marker],tools:[name==='missing'?'absent':'search']};
writeFileSync(join(agent,'mcp.json'),JSON.stringify(registry,null,2));
if(command){
  const dir=join(cwd,'.ytk-memory');mkdirSync(dir);
  const database=join(dir,'memory.sqlite');writeFileSync(database,'');
  writeFileSync(join(cwd,'.ytk-memory.json'),JSON.stringify({project_slug:'gear-lab',database,default_area:'lab'}));
  writeFileSync(join(agent,'memory.json'),JSON.stringify({workspaces:{[cwd]:{provider:'ytk',command,project:'gear-lab',database,area:'lab'}}},null,2));
}
// Never changes the actual home, starts a connector or invokes a model.
console.log(JSON.stringify({root,workspace:cwd,home,agentDir:agent,marker,ytkConfigured:Boolean(command)},null,2));
