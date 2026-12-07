import {configurationSchema} from '../configuration/catalog.ts';
import {isRuntimeKey,runtimeSchema} from '../configuration/runtime-settings.ts';
import {modelRoles} from '../config.ts';
import {validAuthProvider} from '../configuration/authentication.ts';
import {safeLabel} from '../developer/preferences.ts';
import {connectorIdentifier} from '../connectors/policy.ts';
import type {DoctorReport} from '../developer/doctor.ts';

type Descriptor=ReturnType<typeof configurationSchema>['entries'][number];
const descriptors=configurationSchema().entries;
export const sections=[
  {label:'General',ids:['external.term','external.piTuiLog','execution.tui','preferences.portable']},
  {label:'Autenticación',ids:['auth.mode','auth.apiKey','auth.pi','auth.provider']},
  {label:'Modelos',ids:descriptors.filter(e=>e.group==='models').map(e=>e.id)},
  {label:'MCP',ids:['connector.mcp','connector.mcpServers','registry.mcp','execution.tools']},
  {label:'Agent Memory',ids:['connector.memory','component.ytk','registry.memory','component.registration','component.maintenance','connector.memoryWorkspace','connector.memoryBootstrap','connector.memoryCheckpoints','component.capture','execution.memory']},
  {label:'RAG',ids:['connector.rag','registry.rag','execution.rag']},
  {label:'SDD / OpenSpec',ids:['connector.sdd','execution.sdd']},
  {label:'Workflows',ids:['runtime.tuiDefaultRoute','execution.route','execution.session','execution.context','execution.evidence']},
  {label:'Resiliencia',ids:['runtime.timeoutMs','runtime.operationTimeoutMs','runtime.maxModelAttempts','runtime.maxRetries','runtime.retryBaseMs','runtime.retryCapMs','runtime.retryWindow']},
  {label:'Tokens',ids:['runtime.maxReportedTokens']},
  {label:'Telemetría',ids:['runtime.telemetry','runtime.telemetryStorage','runtime.telemetryMaxRuns','runtime.telemetryRetentionDays','runtime.tuiMetricsWindow','execution.telemetry']},
  {label:'Apariencia',ids:['runtime.tuiTitle','runtime.tuiColor','external.noColor']},
  {label:'Diagnóstico',ids:[]},
] as const;
export type SettingsField=Descriptor&{server?:string;targetScope?:'project'};
export type SettingsEditor={field:SettingsField;choices:readonly string[];index:number;initial:string};
export type SettingsCenter={section:number;field:number;editor?:SettingsEditor};
export function settingsFields(section:number,report?:DoctorReport):SettingsField[]{
  const selected=sections[section];if(!selected)return [];
  const fields:SettingsField[]=selected.ids.flatMap(id=>descriptors.filter(e=>e.id===id));
  if(selected.label==='Modelos')fields.push(...fields.map(f=>({...f,label:'Proyecto · '+f.label,targetScope:'project' as const})));
  if(selected.label==='MCP'){
    const template=descriptors.find(e=>e.id==='connector.mcpServers')!;
    const names=[...new Set([...(report?.connectors?.mcp.servers??[]).map(r=>r.name),...(report?.connectorPolicy??[]).flatMap(r=>r.server?[r.server]:[])])].filter(name=>connectorIdentifier(name)&&name.length<=64).sort().slice(0,128);
    for(const name of names)fields.push({...template,id:'connector.mcpServer.'+name,label:'MCP: '+name,kind:'boolean',server:name});
  }
  return fields;
}
export function fieldValue(field:SettingsField,report?:DoctorReport):{value:string;source:string;stored?:string;status?:string;override?:boolean}{
  const unknown={value:'No consultado',source:field.source};
  if(!report)return unknown;
  const id=field.id;
  const storedSettings=field.targetScope==='project'?report.settings?.projectStored:report.settings?.stored;
  if(id==='runtime.retryWindow'){
    const base=report.runtime?.find(r=>r.key==='retryBaseMs'),cap=report.runtime?.find(r=>r.key==='retryCapMs');
    if(!base||!cap)return unknown;
    return {value:base.status==='invalid'||cap.status==='invalid'?'Inválido: revisar base/tope y entorno':base.value+' ms / '+cap.value+' ms',
      source:base.source+' / '+cap.source,stored:[base.stored??'inherit',cap.stored??'inherit'].join(','),override:base.source==='environment'||cap.source==='environment'};
  }
  if(id.startsWith('runtime.')){
    const row=report.runtime?.find(r=>'runtime.'+r.key===id);
    const key=id.slice('runtime.'.length),schema=isRuntimeKey(key)?runtimeSchema[key]:undefined;
    const suffix=schema?.kind==='integer'?' '+schema.unit:'';
    return row?{value:row.status==='invalid'?'Inválido':row.value===null?'Sin límite':String(row.value)+suffix,source:row.source,stored:row.stored===undefined?'Heredado':String(row.stored)+suffix,override:row.source==='environment'}:unknown;
  }
  if(id==='auth.provider'){const a=report.settings?.authentication;return a?{value:a.boundProvider??'Sin vínculo API',stored:a.boundProvider??'Sin vínculo API',source:'user binding'}:unknown;}
  if(id.startsWith('provider.')){
    const role=report.settings?.roles.find(r=>r.role===id.slice(9));if(!role)return unknown;
    const saved=storedSettings?.roleProviders?.find(r=>r.role===role.role)?.value;
    return {value:role.restriction??(role.restriction===null?'Heredado':'Inválido'),source:role.restrictionSource??field.source,stored:saved===null?'Heredado':saved??'No disponible',override:field.targetScope!=='project'&&role.restrictionSource==='project-role'};
  }
  if(id==='provider'||id.startsWith('model.')){
    const role=report.settings?.roles.find(r=>r.role===(id==='provider'?'default':id.slice(6)));
    if(!role)return unknown;
    const stored=storedSettings;
    const saved=id==='provider'?stored?.provider:stored?.models.find(r=>r.role===role.role)?.value;
    const info={stored:saved===null?'Heredado':saved??'No disponible'};
    // Preserve candidate and source even if authentication or a role restriction blocks execution.
    if(role.status==='error'&&(id==='provider'?role.provider===undefined:role.model===undefined))return {value:'Inválido',source:field.source,...info};
    const source=id==='provider'?role.providerSource:role.modelSource;
    return {value:(id==='provider'?role.provider:role.model)??(id==='provider'?'Desconocido':'Automático'),source:source??field.source,...info,override:source?.startsWith('environment')||field.targetScope!=='project'&&source?.startsWith('project')};
  }
  if(id==='auth.mode'){const a=report.settings?.authentication;return a?{value:a.mode,source:a.source,stored:a.stored??'Heredado',override:a.source==='environment'}:unknown;}
  if(id==='auth.apiKey'){const a=report.settings;return {value:a?.apiKeyConfigured?'Entorno (no verificada)':a?.credentialStore?.backend?'Almacén no consultado':'Sin credencial de entorno',source:a?.apiKeyConfigured?'environment':a?.credentialStore?.backend??'Entorno / almacén no disponible'};}
  if(id==='auth.pi')return {value:report.modelCatalog?.source==='api-static'?'No verificado (modo API)':report.checks.find(c=>c.id==='catalog')?.status??'No verificado',source:field.source};
  if(id==='component.ytk'&&report.ytkComponent){const c=report.ytkComponent;return {value:c.managed,source:'Catálogo '+c.catalog.version,status:c.catalog.installationAllowed?'Aprobación requerida':'Bloqueado: confianza/compatibilidad pendientes'};}
  if(id==='component.maintenance')return {value:'Seleccionar acción',source:field.source,status:'Requiere releases aprobadas; migración aislada; nunca en sitio'};
  if(id==='component.registration'&&report.ytkComponent)return {value:report.ytkComponent.registration,source:field.source,status:'Requiere release compatible con init y standalone MCP'};
  if(id==='registry.memory'&&report.ytkComponent){
    const c=report.ytkComponent;
    return {value:c.registration,source:field.source+' (solo configuración)',status:'Binario: '+c.managed+'; selección: '+c.selection+'; candidato '+c.catalog.version+'; recibo '+(report.ytkMaintenance?.receipt??'no inspeccionado')+'; versión no verificada; instalación y mantenimiento bloqueados'};
  }
  const offer=id==='connector.memoryBootstrap'?'bootstrap':id==='connector.memoryCheckpoints'?'checkpoints':undefined;
  const kind=field.server?'mcp':id==='connector.memoryWorkspace'||offer?'memory':id.split('.')[1];
  if(kind==='memory'||kind==='mcp'||kind==='sdd'||kind==='rag'){
    const status=field.server?report.connectors?.mcp.servers.find(s=>s.name===field.server)?.status:report.connectors?.[kind].status;
    const policy=report.connectorPolicy?.find(r=>r.kind===kind&&r.server===field.server&&Boolean(r.workspace)===(id==='connector.memoryWorkspace')&&r.offer===offer);
    if(field.editor==='connector'&&field.kind==='boolean'&&policy)return {value:policy.enabled?'on':'off',source:policy.source,stored:policy.stored===null?'Heredado':policy.stored?'on':'off',status:status??'No inspeccionado',override:policy.source==='global-deny'};
    if(status)return {value:status,source:field.source+' (solo configuración)'};
  }
  return unknown;
}
export function canEdit(field:SettingsField){
  return field.editor==='portable'||field.editor==='component'||field.editor==='credential'||field.editor==='auth-provider'||field.editor==='role-provider'||field.editor==='auth'||field.editor==='runtime'||field.editor==='runtime-pair'||field.editor==='model'||field.editor==='provider'||field.editor==='connector'&&(field.kind==='boolean');
}
export function canInherit(field:SettingsField){return field.editor==='provider'||field.editor==='role-provider'||field.editor==='auth'||field.editor==='runtime'||field.editor==='runtime-pair'||field.editor==='model'||field.editor==='connector'&&field.kind==='boolean';}
export function createSettingsEditor(field:SettingsField,report?:DoctorReport):SettingsEditor|undefined{
  if(!canEdit(field))return undefined;
  let choices:readonly string[]=[];
  if(field.editor==='portable')choices=['omit','export','preview','import'];
  if(field.editor==='component')choices=field.id==='component.registration'?['omit','configure','probe']:field.id==='component.capture'?['omit','capture']:field.id==='component.maintenance'?['omit','check-updates','backup','list-backups','restore','update','rollback','migrate-copy','migrate-activate','activate-copy','rollback-data','detach','reattach','uninstall']:['omit','install'];
  if(field.editor==='credential')choices=['check','set','remove'];
  if(field.editor==='auth')choices=['pi-subscription','api-key','--inherit'];
  const auth=report?.settings?.authentication;
  // Only authorized provider options; technical entry remains available for explicit API binding.
  const candidate=auth?.mode==='pi-subscription'?'openai':auth?.mode==='api-key'?auth.boundProvider??report?.settings?.providerCandidate?.value:undefined;
  if((field.editor==='provider'||field.editor==='role-provider')&&validAuthProvider(candidate))choices=['--inherit',candidate];
  if(field.editor==='runtime'&&field.kind==='enum'&&Array.isArray(field.constraints))choices=['--inherit',...field.constraints.filter((v):v is string=>typeof v==='string')];
  if(field.kind==='boolean')choices=field.editor==='connector'?['off','on','--inherit']:['false','true','--inherit'];
  if(field.editor==='model'&&report?.availableModels?.length)choices=['--inherit',...report.availableModels.filter(m=>safeLabel(m))];
  // Start with the user's saved preference, never copy an override into a file.
  const info=fieldValue(field,report);
  const storedSettings=field.targetScope==='project'?report?.settings?.projectStored:report?.settings?.stored;
  let saved:string|null|undefined;
  if(field.editor==='runtime-pair')saved=info.stored??'inherit,inherit';
  else if(field.editor==='runtime'){
    const row=report?.runtime?.find(r=>'runtime.'+r.key===field.id);
    if(row)saved=row.stored===undefined?null:String(row.stored);
  }else if(field.editor==='auth')saved=report?.settings?.authentication?.stored;
  else if(field.editor==='auth-provider')saved=auth?.boundProvider;
  else if(field.editor==='provider')saved=storedSettings?.provider;
  else if(field.editor==='role-provider')saved=storedSettings?.roleProviders?.find(r=>r.role===field.id.slice(9))?.value;
  else if(field.editor==='model')saved=storedSettings?.models.find(r=>r.role===field.id.slice(6))?.value;
  else if(field.editor==='connector'){
    const offer=field.id==='connector.memoryBootstrap'?'bootstrap':field.id==='connector.memoryCheckpoints'?'checkpoints':undefined;
    const row=report?.connectorPolicy?.find(r=>r.kind===(field.server?'mcp':field.id==='connector.memoryWorkspace'||offer?'memory':field.id.slice('connector.'.length))&&r.server===field.server&&Boolean(r.workspace)===(field.id==='connector.memoryWorkspace')&&r.offer===offer);
    if(row)saved=row.stored===null?null:row.stored?'on':'off';
  }
  const initial=saved??'';
  if(field.editor==='model'&&saved&&safeLabel(saved)&&choices.length&&!choices.includes(saved))choices=[...choices,saved];
  const selected=choices.indexOf(saved===null?'--inherit':saved??(field.editor==='connector'?'off':info.value));
  return {field,choices,index:Math.max(0,selected),initial};
}
/** Only schema-selected intents, never a command line. Domain service repeats
 * validation, approval, snapshot and concurrency checks before persistence. */
export function settingsArgs(field:SettingsField,value:string):string[]{
  if(!canEdit(field))throw new Error('Opción no editable todavía.');
  if(value==='--inherit'&&!canInherit(field))throw new Error('Esta opción no admite herencia.');
  if(field.editor==='portable'){
    if(field.id!=='preferences.portable'||!['export','preview','import'].includes(value))throw new Error('Acción de portabilidad inválida.');
    return ['config','portable',value];
  }
  if(field.editor==='component'){
    if(field.id==='component.maintenance'&&['check-updates','backup','list-backups','restore','update','rollback','migrate-copy','migrate-activate','activate-copy','rollback-data','detach','reattach','uninstall'].includes(value))return ['component',value,'ytk-memory'];
    if(field.id==='component.capture'&&value==='capture')return ['memory','capture','--guided'];
    if(field.id==='component.registration'&&(value==='configure'||value==='probe'))return ['component',value==='configure'?'register':'probe','ytk-memory'];
    if(field.id!=='component.ytk'||value!=='install')throw new Error('Elegí una acción válida o salir con Esc.');
    return ['component','install','ytk-memory'];
  }
  if(field.editor==='credential'){
    if(field.id!=='auth.apiKey'||!['check','set','remove'].includes(value))throw new Error('Acción de credencial inválida.');
    return ['config','credential',value];
  }
  if(field.editor==='auth'){
    if(field.id!=='auth.mode'||!['pi-subscription','api-key','--inherit'].includes(value))throw new Error('Modo de autenticación inválido.');
    return ['config','auth',value];
  }
  if(field.editor==='runtime-pair'){
    if(field.id!=='runtime.retryWindow')throw new Error('Preferencia desconocida.');
    const pair=value==='--inherit'?['inherit','inherit']:value.split(',').map(v=>v.trim());
    if(pair.length!==2||pair.some(v=>v!=='inherit'&&(!/^[1-9][0-9]{0,4}$/.test(v)||Number(v)>60000)))
      throw new Error('Ingresá base,tope en ms (1–60000), o inherit por valor.');
    return ['config','retry-window',...pair.map(v=>v==='inherit'?'--inherit':v)];
  }
  if(field.editor==='runtime'){
    const key=field.id.slice('runtime.'.length);
    if(!isRuntimeKey(key))throw new Error('Preferencia desconocida.');
    const schema=runtimeSchema[key];
    if(value!=='--inherit'){
      if(schema.kind==='boolean'&&value!=='true'&&value!=='false')throw new Error('Seleccioná verdadero o falso.');
      if(schema.kind==='integer'&&(!/^(0|[1-9][0-9]{0,7})$/.test(value)||Number(value)<schema.min||Number(value)>schema.max))throw new Error('Ingresá un entero entre '+schema.min+' y '+schema.max+'.');
      if(schema.kind==='enum'&&!(schema.choices as readonly string[]).includes(value))throw new Error('Seleccioná una opción válida.');
      if(schema.kind==='title'&&(!value.length||value.length>schema.maxLength||/[\x00-\x1f\x7f-\x9f\u2028\u2029\p{Cf}]/u.test(value)))throw new Error('Título inválido.');
    }
    return ['config','runtime',key,value];
  }
  if(field.editor==='auth-provider'){
    if(field.id!=='auth.provider'||!validAuthProvider(value))throw new Error('Identificador de proveedor API inválido.');
    return ['config','auth','api-key',value];
  }
  if(field.editor==='provider'||field.editor==='role-provider'){
    if(value!=='--inherit'&&!validAuthProvider(value))throw new Error('Identificador de proveedor inválido.');
    if(field.editor==='provider')return ['config',...(field.targetScope==='project'?['project']:[]),'provider',value];
    const role=field.id.slice(9);if(role==='default'||!modelRoles.some(r=>r===role))throw new Error('Rol inválido.');
    return ['config',...(field.targetScope==='project'?['project']:[]),'role-provider',role,value];
  }
  if(field.editor==='model'){
    const role=field.id.slice(6);
    if(!modelRoles.some(r=>r===role)||value!=='--inherit'&&!safeLabel(value))throw new Error('Identificador de modelo inválido.');
    return ['config',...(field.targetScope==='project'?['project']:[]),'model',role,value];
  }
  if(['connector.memoryBootstrap','connector.memoryCheckpoints'].includes(field.id)&&['on','off','--inherit'].includes(value))return ['config','connector',field.id.slice('connector.'.length),value];
  if(field.id==='connector.memoryWorkspace'&&['on','off','--inherit'].includes(value))return ['config','connector','memory',value,'--workspace'];
  const kind=field.server?'mcp':field.id.slice('connector.'.length);
  if(!['memory','mcp','sdd','rag'].includes(kind)||!['on','off','--inherit'].includes(value)||field.server&&!connectorIdentifier(field.server))throw new Error('Selección de conector inválida.');
  return ['config','connector',kind,value,...(field.server?[field.server]:[])];
}
