import {GearFailure} from '../reliability/failure.ts';
import {readOperationLimits} from '../reliability/operation-budget.ts';
import {DEFAULT_RETRY_BASE_MS,DEFAULT_RETRY_CAP_MS} from '../reliability/retry.ts';
import {MAX_STORED_RUNS} from '../telemetry/storage.ts';

type Scalar=string|number|boolean;
type Field=Readonly<{env:string;label:string;description:string;apply:'next-run'|'next-tui'}&
  ({kind:'integer';min:number;max:number;default:number|null;unit:'ms'|'tokens'|'attempts'|'runs'|'days'}|
   {kind:'boolean';default:boolean}|{kind:'title';default:string;maxLength:number}|{kind:'enum';default:string;choices:readonly string[]})>;
/** Non-secret, user-only preferences. The existing runtime parsers remain
 * authoritative for environment overrides; no mutation of process.env. */
export const runtimeSchema=Object.freeze({
  timeoutMs:{env:'YOUR_GEAR_TIMEOUT_MS',label:'Timeout total',description:'Deadline cooperativo de la invocación, incluidos gates.',apply:'next-run',kind:'integer',min:1,max:86400000,default:null,unit:'ms'},
  operationTimeoutMs:{env:'YOUR_GEAR_OPERATION_TIMEOUT_MS',label:'Timeout por modelo',description:'Deadline cooperativo por intento SDK.',apply:'next-run',kind:'integer',min:1,max:86400000,default:null,unit:'ms'},
  maxModelAttempts:{env:'YOUR_GEAR_MAX_MODEL_ATTEMPTS',label:'Intentos de modelo',description:'Presupuesto compartido de intentos SDK.',apply:'next-run',kind:'integer',min:1,max:1000,default:null,unit:'attempts'},
  maxRetries:{env:'YOUR_GEAR_MAX_RETRIES',label:'Reintentos',description:'Solo razonamiento elegible, sin replay de herramientas.',apply:'next-run',kind:'integer',min:0,max:5,default:0,unit:'attempts'},
  retryBaseMs:{env:'YOUR_GEAR_RETRY_BASE_MS',label:'Espera inicial',description:'Base del backoff con jitter.',apply:'next-run',kind:'integer',min:1,max:60000,default:DEFAULT_RETRY_BASE_MS,unit:'ms'},
  retryCapMs:{env:'YOUR_GEAR_RETRY_CAP_MS',label:'Espera máxima',description:'Tope del backoff.',apply:'next-run',kind:'integer',min:1,max:60000,default:DEFAULT_RETRY_CAP_MS,unit:'ms'},
  maxReportedTokens:{env:'YOUR_GEAR_MAX_REPORTED_TOKENS',label:'Tokens reportados',description:'Presupuesto cooperativo de uso reportado, no tope de facturación.',apply:'next-run',kind:'integer',min:1,max:99999999,default:null,unit:'tokens'},
  telemetry:{env:'YOUR_GEAR_TELEMETRY',label:'Telemetría',description:'Stream opt-in, sin prompts ni código.',apply:'next-run',kind:'boolean',default:false},
  telemetryStorage:{env:'YOUR_GEAR_TELEMETRY_STORAGE',label:'Guardar telemetría',description:'Persistencia local opt-in; requiere telemetría.',apply:'next-run',kind:'boolean',default:false},
  telemetryMaxRuns:{env:'YOUR_GEAR_TELEMETRY_MAX_RUNS',label:'Trazas retenidas',description:'Cuota local de ejecuciones.',apply:'next-run',kind:'integer',min:1,max:MAX_STORED_RUNS,default:MAX_STORED_RUNS,unit:'runs'},
  telemetryRetentionDays:{env:'YOUR_GEAR_TELEMETRY_RETENTION_DAYS',label:'Retención',description:'Días de retención de trazas locales.',apply:'next-run',kind:'integer',min:1,max:365,default:30,unit:'days'},
  tuiDefaultRoute:{env:'YOUR_GEAR_TUI_DEFAULT_ROUTE',label:'Ruta inicial TUI',description:'Direct, auto o plan al abrir sin flags. No concede herramientas, persistencia ni ejecución SDD. Flags explícitos prevalecen.',apply:'next-tui',kind:'enum',default:'direct',choices:['direct','auto','plan']},
  tuiMetricsWindow:{env:'YOUR_GEAR_TUI_METRICS_WINDOW',label:'Ventana inicial de métricas',description:'Intervalo inicial del historial local. No cambia retención ni exporta.',apply:'next-tui',kind:'enum',default:'7',choices:['7','30','90','all']},
  tuiTitle:{env:'YOUR_GEAR_TUI_TITLE',label:'Título TUI',description:'Texto visible, sin controles ni secretos.',apply:'next-tui',kind:'title',default:'YOUR GEAR',maxLength:40},
  tuiColor:{env:'YOUR_GEAR_TUI_COLOR',label:'Colores TUI',description:'Color decorativo; NO_COLOR prevalece.',apply:'next-tui',kind:'boolean',default:true},
} as const satisfies Record<string,Field>);
export type RuntimeKey=keyof typeof runtimeSchema;
type FieldValue<F>=F extends {kind:'integer'}?number:F extends {kind:'boolean'}?boolean:string;
export type RuntimePreferences=Partial<{[K in RuntimeKey]:FieldValue<(typeof runtimeSchema)[K]>}>;
export type RuntimeFile={schema:1;values:RuntimePreferences};
export const runtimeKeys=Object.freeze(Object.keys(runtimeSchema) as RuntimeKey[]);
export const isRuntimeKey=(key:string):key is RuntimeKey=>Object.hasOwn(runtimeSchema,key);
const invalid=(key?:RuntimeKey)=>new GearFailure('invalid-configuration','Preferencias runtime inválidas'+(key?': '+key:'')+'.');
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function validTitle(value:unknown,max:number):value is string{
  return typeof value==='string'&&value.length>0&&value.length<=max&&!/[\x00-\x1f\x7f-\x9f\u2028\u2029\p{Cf}]/u.test(value);
}
function validValue(field:Field,value:unknown):value is Scalar{
  if(field.kind==='boolean')return typeof value==='boolean';
  if(field.kind==='title')return validTitle(value,field.maxLength);
  if(field.kind==='enum')return typeof value==='string'&&field.choices.includes(value);
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=field.min&&value<=field.max;
}
function preferenceEnvironment(values:RuntimePreferences):NodeJS.ProcessEnv{
  const env:NodeJS.ProcessEnv={};
  for(const key of runtimeKeys){
    const value=values[key];
    if(value!==undefined)env[runtimeSchema[key].env]=typeof value==='boolean'?(value?'1':'0'):String(value);
  }
  return env;
}
export function parseRuntimeFile(raw:string):RuntimeFile{
  let value:unknown;
  try{value=JSON.parse(raw);}catch{throw invalid();}
  if(!record(value)||value.schema!==1||Object.keys(value).length!==2||!record(value.values))throw invalid();
  for(const [key,entry] of Object.entries(value.values)){
    if(!isRuntimeKey(key))throw invalid();
    if(!validValue(runtimeSchema[key],entry))throw invalid(key);
  }
  const values=value.values as RuntimePreferences;
  // Stored settings must remain valid after removing an environment override.
  readOperationLimits(preferenceEnvironment(values));
  return {schema:1,values};
}
export function editRuntimeFile(file:RuntimeFile,key:RuntimeKey,raw:string):RuntimeFile{
  const values:Record<string,unknown>={...file.values};
  if(raw==='--inherit')delete values[key];
  else{
    const field:Field=runtimeSchema[key];
    const value=field.kind==='boolean'?(raw==='true'?true:raw==='false'?false:undefined):
      field.kind==='integer'&&/^(0|[1-9][0-9]{0,7})$/.test(raw)?Number(raw):field.kind==='title'||field.kind==='enum'?raw:undefined;
    if(!validValue(field,value))throw invalid(key);
    values[key]=value;
  }
  return parseRuntimeFile(JSON.stringify({schema:1,values}));
}
/** Edit both backoff bounds as one transaction; intermediate states need not
 * be valid, but the final stored pair must pass the authoritative parser. */
export function editRetryWindow(file:RuntimeFile,base:string,cap:string):RuntimeFile{
  const values={...file.values};
  for(const [key,raw] of [['retryBaseMs',base],['retryCapMs',cap]] as const){
    if(raw==='--inherit')delete values[key];
    else{
      if(!/^[1-9][0-9]{0,4}$/.test(raw)||Number(raw)>60000)throw invalid(key);
      values[key]=Number(raw);
    }
  }
  return parseRuntimeFile(JSON.stringify({schema:1,values}));
}
export type RuntimeRow=Readonly<{key:RuntimeKey;source:'environment'|'user'|'default';value:Scalar|null;stored?:Scalar;status:'valid'|'invalid';scope:'user';sensitivity:'non-secret';apply:Field['apply']}>;
/** Narrow projection: never copy arbitrary process environment or auth secrets.
 * Expose only validated values in rows, not raw invalid numeric overrides. */
export function resolveRuntimePreferences(values:RuntimePreferences,env:NodeJS.ProcessEnv){
  const effective:NodeJS.ProcessEnv=preferenceEnvironment(values);
  const rows:RuntimeRow[]=runtimeKeys.map(key=>{
    const field:Field=runtimeSchema[key];
    if(env[field.env]!==undefined)effective[field.env]=env[field.env];
    const raw=effective[field.env],stored=values[key];
    const source:RuntimeRow['source']=env[field.env]!==undefined?'environment':values[key]!==undefined?'user':'default';
    let value:Scalar|null=field.default,status:RuntimeRow['status']='valid';
    if(raw!==undefined){
      if(field.kind==='boolean')value=field.default?raw!=='0':raw==='1';
      else if(field.kind==='title')value=validTitle(raw,field.maxLength)?raw:field.default;
      else if(field.kind==='enum'){if(field.choices.includes(raw))value=raw;else{value=field.default;status='invalid';}}
      else if(/^(0|[1-9][0-9]{0,7})$/.test(raw)&&validValue(field,Number(raw)))value=Number(raw);
      else{value=null;status='invalid';}
    }
    if(key==='tuiColor'&&env.NO_COLOR!==undefined){effective.NO_COLOR=env.NO_COLOR;return Object.freeze({key,source:'environment',value:false,stored,status,scope:'user',sensitivity:'non-secret',apply:field.apply});}
    return Object.freeze({key,source,value,stored,status,scope:'user',sensitivity:'non-secret',apply:field.apply});
  });
  // A valid scalar can still participate in an invalid effective pair.
  const base=rows.find(row=>row.key==='retryBaseMs')!,cap=rows.find(row=>row.key==='retryCapMs')!;
  if(typeof base.value==='number'&&typeof cap.value==='number'&&base.value>cap.value){
    for(const key of ['retryBaseMs','retryCapMs']){
      const index=rows.findIndex(row=>row.key===key);
      rows[index]=Object.freeze({...rows[index],status:'invalid' as const});
    }
  }
  return Object.freeze({env:Object.freeze(effective),rows:Object.freeze(rows)});
}
