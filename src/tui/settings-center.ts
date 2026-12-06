import {configurationSchema} from '../configuration/catalog.ts';
import {isRuntimeKey,runtimeSchema} from '../configuration/runtime-settings.ts';
import {modelRoles} from '../config.ts';
import {safeLabel} from '../developer/preferences.ts';
import {connectorIdentifier} from '../connectors/policy.ts';
import type {DoctorReport} from '../developer/doctor.ts';

type Descriptor=ReturnType<typeof configurationSchema>['entries'][number];
const descriptors=configurationSchema().entries;
export const sections=[
  {label:'General',ids:['external.term','external.piTuiLog','execution.tui']},
  {label:'Autenticación',ids:['auth.mode','auth.apiKey','auth.pi']},
  {label:'Modelos',ids:descriptors.filter(e=>e.group==='models').map(e=>e.id)},
  {label:'MCP',ids:['connector.mcp','connector.mcpServers','registry.mcp','execution.tools']},
  {label:'Agent Memory',ids:['connector.memory','registry.memory','execution.memory']},
  {label:'RAG',ids:['connector.rag','registry.rag','execution.rag']},
  {label:'SDD / OpenSpec',ids:['connector.sdd','execution.sdd']},
  {label:'Workflows',ids:['execution.route','execution.session','execution.context','execution.evidence']},
  {label:'Resiliencia',ids:['runtime.timeoutMs','runtime.operationTimeoutMs','runtime.maxModelAttempts','runtime.maxRetries','runtime.retryBaseMs','runtime.retryCapMs']},
  {label:'Tokens',ids:['runtime.maxReportedTokens']},
  {label:'Telemetría',ids:['runtime.telemetry','runtime.telemetryStorage','runtime.telemetryMaxRuns','runtime.telemetryRetentionDays','execution.telemetry']},
  {label:'Apariencia',ids:['runtime.tuiTitle','runtime.tuiColor','external.noColor']},
  {label:'Diagnóstico',ids:[]},
] as const;
export type SettingsField=Descriptor&{server?:string};
export type SettingsEditor={field:SettingsField;choices:readonly string[];index:number};
export type SettingsCenter={section:number;field:number;editor?:SettingsEditor};
export function settingsFields(section:number,report?:DoctorReport):SettingsField[]{
  const selected=sections[section];if(!selected)return [];
  const fields:SettingsField[]=selected.ids.flatMap(id=>descriptors.filter(e=>e.id===id));
  if(selected.label==='MCP'){
    const template=descriptors.find(e=>e.id==='connector.mcpServers')!;
    for(const row of report?.connectors?.mcp.servers??[]){
      if(connectorIdentifier(row.name)&&row.name.length<=64)fields.push({...template,id:'connector.mcpServer.'+row.name,label:'MCP: '+row.name,kind:'boolean',server:row.name});
    }
  }
  return fields;
}
export function fieldValue(field:SettingsField,report?:DoctorReport):{value:string;source:string}{
  const unknown={value:'No consultado',source:field.source};
  if(!report)return unknown;
  const id=field.id;
  if(id.startsWith('runtime.')){
    const row=report.runtime?.find(r=>'runtime.'+r.key===id);
    return row?{value:row.status==='invalid'?'Inválido':row.value===null?'Sin límite':String(row.value),source:row.source}:unknown;
  }
  if(id==='provider'||id.startsWith('model.')){
    const role=report.settings?.roles.find(r=>r.role===(id==='provider'?'default':id.slice(6)));
    if(!role)return unknown;
    if(role.status==='error')return {value:'Inválido',source:field.source};
    return id==='provider'?{value:role.provider??'Desconocido',source:role.providerSource??field.source}:{value:role.model??'Automático',source:role.modelSource??field.source};
  }
  if(id==='auth.mode')return {value:report.settings?.authMode??'Desconocido',source:field.source};
  if(id==='auth.apiKey')return {value:report.settings?.apiKeyConfigured?'Configurada (no verificada)':'No configurada para modo API',source:field.source};
  if(id==='auth.pi')return {value:report.checks.find(c=>c.id==='catalog')?.status??'No verificado',source:field.source};
  const kind=id.split('.')[1];
  if(kind==='memory'||kind==='mcp'||kind==='sdd'||kind==='rag'){
    const status=field.server?report.connectors?.mcp.servers.find(s=>s.name===field.server)?.status:report.connectors?.[kind].status;
    if(status)return {value:status,source:field.source+' (solo configuración)'};
  }
  return unknown;
}
export function canEdit(field:SettingsField){
  return field.editor==='runtime'||field.editor==='model'||field.editor==='provider'||field.editor==='connector'&&(field.kind==='boolean');
}
export function canInherit(field:SettingsField){return field.editor==='runtime'||field.editor==='model';}
export function createSettingsEditor(field:SettingsField,report?:DoctorReport):SettingsEditor|undefined{
  if(!canEdit(field))return undefined;
  let choices:readonly string[]=[];
  if(field.kind==='boolean')choices=field.editor==='connector'?['off','on']:['false','true','--inherit'];
  if(field.editor==='model'&&report?.availableModels?.length)choices=['--inherit',...report.availableModels.filter(m=>safeLabel(m))];
  // Start at the effective value when it is represented; no implicit saving.
  const current=fieldValue(field,report).value;
  const selected=choices.indexOf(field.editor==='connector'?['configured','not-configured','selection-required'].includes(current)?'on':'off':current);
  return {field,choices,index:Math.max(0,selected)};
}
/** Only schema-selected intents, never a command line. Domain service repeats
 * validation, approval, snapshot and concurrency checks before persistence. */
export function settingsArgs(field:SettingsField,value:string):string[]{
  if(!canEdit(field))throw new Error('Opción no editable todavía.');
  if(value==='--inherit'&&!canInherit(field))throw new Error('Esta opción no admite herencia.');
  if(field.editor==='runtime'){
    const key=field.id.slice('runtime.'.length);
    if(!isRuntimeKey(key))throw new Error('Preferencia desconocida.');
    const schema=runtimeSchema[key];
    if(value!=='--inherit'){
      if(schema.kind==='boolean'&&value!=='true'&&value!=='false')throw new Error('Seleccioná verdadero o falso.');
      if(schema.kind==='integer'&&(!/^(0|[1-9][0-9]{0,7})$/.test(value)||Number(value)<schema.min||Number(value)>schema.max))throw new Error('Ingresá un entero entre '+schema.min+' y '+schema.max+'.');
      if(schema.kind==='title'&&(!value.length||value.length>schema.maxLength||/[\x00-\x1f\x7f-\x9f\u2028\u2029\p{Cf}]/u.test(value)))throw new Error('Título inválido.');
    }
    return ['config','runtime',key,value];
  }
  if(field.editor==='provider'){
    if(!safeLabel(value,64))throw new Error('Identificador de proveedor inválido.');
    return ['config','provider',value];
  }
  if(field.editor==='model'){
    const role=field.id.slice(6);
    if(!modelRoles.some(r=>r===role)||value!=='--inherit'&&!safeLabel(value))throw new Error('Identificador de modelo inválido.');
    return ['config','model',role,value];
  }
  const kind=field.server?'mcp':field.id.slice('connector.'.length);
  if(!['memory','mcp','sdd','rag'].includes(kind)||!['on','off'].includes(value)||field.server&&!connectorIdentifier(field.server))throw new Error('Selección de conector inválida.');
  return ['config','connector',kind,value,...(field.server?[field.server]:[])];
}
