import {isAbsolute} from 'node:path';

export type StorageSelection=Readonly<{project:string;database:string;area?:string}>;
export type StorageIntent='create'|'reuse';
export type StorageStep='preview'|'confirm'|'doctor';
export type StorageReport=Readonly<{
  schema:1;operation:'init'|'storage-doctor';status:'create'|'reuse'|'created'|'reused'|'ready';
  projectId:string;database:string;area?:string;
}>;
const fail=()=>new Error('Contrato de almacenamiento YTK inválido o diferente de la selección aprobada.');
const label=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&v.trim()===v&&!/[\x00-\x1f\x7f-\x9f\p{Cf}]/u.test(v);
function validate(selection:StorageSelection){
  if(!label(selection.project,200)||!label(selection.database,4096)||!isAbsolute(selection.database)||
    /[?#]/.test(selection.database)||(selection.area!==undefined&&!label(selection.area,100)))throw fail();
}
export function storageArgs(selection:StorageSelection,step:StorageStep,intent:StorageIntent):string[]{
  validate(selection);
  if(!['preview','confirm','doctor'].includes(step)||!['create','reuse'].includes(intent))throw fail();
  return [step==='doctor'?'storage-doctor':'init','--project',selection.project,'--database',selection.database,
    ...(selection.area===undefined?[]:['--area',selection.area]),'--json',
    ...(step==='preview'?['--dry-run']:step==='confirm'?['--confirm','--expect',intent]:[])];
}
export function parseStorageReport(raw:string,selection:StorageSelection,step:StorageStep,intent:StorageIntent):StorageReport{
  validate(selection);
  if(Buffer.byteLength(raw)>16*1024)throw fail();
  let v:unknown;try{v=JSON.parse(raw);}catch{throw fail();}
  if(!v||typeof v!=='object'||Array.isArray(v))throw fail();
  const row=v as Record<string,unknown>,keys=['schema','operation','status','projectId','database',...(selection.area===undefined?[]:['area'])];
  const operation=step==='doctor'?'storage-doctor':'init';
  const status=step==='doctor'?'ready':step==='preview'?intent:intent==='create'?'created':'reused';
  if(Object.keys(row).length!==keys.length||!keys.every(k=>Object.hasOwn(row,k))||
    row.schema!==1||row.operation!==operation||row.status!==status||row.projectId!==selection.project||
    row.database!==selection.database||row.area!==selection.area)throw fail();
  return Object.freeze({schema:1,operation,status,projectId:selection.project,database:selection.database,
    ...(selection.area===undefined?{}:{area:selection.area})});
}
type Ports={
  signal:AbortSignal;
  /** Must verify the already trusted executable and revalidate approved selection,
   * registry, policy, lock and paths. Production adapter is a later integration. */
  assertCurrent:()=>void;
  approve:(description:string)=>Promise<boolean>;
  run:(args:readonly string[],signal:AbortSignal)=>Promise<string>;
};
/** Contract orchestration only: no subprocess, FS, registry writes or MCP probe.
 * No production caller until the independently approved native contract is released.
 * No silent create when a requested existing database is missing. */
export async function initializeStorage(selection:StorageSelection,intent:StorageIntent,ports:Ports){
  validate(selection);
  if(!['create','reuse'].includes(intent))throw fail();
  const scope=Object.freeze({...selection});
  const check=()=>{if(ports.signal.aborted)throw new Error('Inicialización YTK cancelada. Revisá estado antes de reintentar.');ports.assertCurrent();};
  const run=async(step:StorageStep)=>{
    check();
    const raw=await ports.run(storageArgs(scope,step,intent),ports.signal);
    check();
    return parseStorageReport(raw,scope,step,intent);
  };
  check();
  if(!await ports.approve('Consultar almacenamiento con binario YTK previamente validado, sin migraciones ni registro:\n'+JSON.stringify({selection:scope,intent},null,2)))
    return {status:'rejected' as const,phase:'preview' as const};
  const preview=await run('preview');
  if(!await ports.approve('Confirmar operación YTK '+intent+' con el alcance exacto:\n'+JSON.stringify(preview,null,2)+
    '\nNo activa memoria ni concede permisos de MCP. Si cambia la existencia de la base, debe bloquearse.'))
    return {status:'rejected' as const,phase:'confirm' as const};
  const confirmed=await run('confirm');
  const doctor=await run('doctor');
  return {status:'ready-for-registry-review' as const,confirmed,doctor,registered:false,activated:false};
}
