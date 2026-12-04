import {join} from 'node:path';
import {modelRoles,roleModelEnv,mergeSettings,readConfiguration,type ModelRole,type FileSettings,type Configuration} from '../config.ts';
import {describeFailure} from '../reliability/failure.ts';
import {readOperationLimits} from '../reliability/operation-budget.ts';
import {readDeadlineMs} from '../reliability/deadline.ts';
import {workspaceLockStatus} from '../reliability/workspace-lock.ts';
import {listConnectors} from '../connectors/registry.ts';
import {readStorageLimits} from '../telemetry/storage.ts';
import {availableSubscriptionModels,type BasicModel,type ModelCatalog} from '../model-selection.ts';
import {readConfigSnapshot,settingsFrom,policyFrom,safeLabel} from './preferences.ts';

export type Environment={cwd:string;agentDir:string;env:NodeJS.ProcessEnv;interactive:boolean;nodeVersion?:string;platform?:string};
type Source='environment-role'|'environment'|'project-role'|'user-role'|'project'|'user'|'default';
type Status='ok'|'warning'|'error'|'not-checked';
type Check={id:string;status:Status;message:string;action?:string};
type RoleView={role:ModelRole;status:'configured'|'automatic'|'error';provider?:string;model?:string|null;
  providerSource?:Source;modelSource?:Source;failureCode?:ReturnType<typeof describeFailure>['code']};
function sourceFor(role:ModelRole,user:FileSettings,project:FileSettings,env:NodeJS.ProcessEnv):Source{
  const roleEnv=roleModelEnv(role);
  if(roleEnv&&env[roleEnv]?.trim())return 'environment-role';
  if(env.YOUR_GEAR_MODEL?.trim())return 'environment';
  if(role!=='default'){
    if(project.agents?.[role]?.model?.trim())return 'project-role';
    if(user.agents?.[role]?.model?.trim())return 'user-role';
  }
  return project.model?.trim()?'project':user.model?.trim()?'user':'default';
}
function providerSource(user:FileSettings,project:FileSettings,env:NodeJS.ProcessEnv):Source{
  return env.YOUR_GEAR_PROVIDER?.trim()?'environment':project.provider?.trim()?'project':user.provider?.trim()?'user':'default';
}
function supportedNode(version:string){
  const m=/^(\d+)\.(\d+)\./.exec(version);
  return !!m&&(Number(m[1])>22||Number(m[1])===22&&Number(m[2])>=19);
}
export function readDeveloperSettings(location:Environment){
  const userSnapshot=readConfigSnapshot(location.agentDir,'config.json');
  const projectSnapshot=readConfigSnapshot(join(location.cwd,'.your-gear'),'config.json',false);
  const user=settingsFrom(userSnapshot),project=settingsFrom(projectSnapshot);
  const merged=mergeSettings(user,project);
  const roles:RoleView[]=modelRoles.map(role=>{
    try{
      const config=readConfiguration(['diagnostic'],location.env,merged,role);
      if(!safeLabel(config.provider,64)||config.modelId!==undefined&&!safeLabel(config.modelId))
        return {role,status:'error',failureCode:'invalid-configuration'};
      return {role,status:config.modelId?'configured':'automatic',provider:config.provider,model:config.modelId??null,
        providerSource:providerSource(user,project,location.env),modelSource:sourceFor(role,user,project,location.env)};
    }catch(error){return {role,status:'error',failureCode:describeFailure(error).code};}
  });
  const mode=location.env.YOUR_GEAR_AUTH_MODE?.trim()||'pi-subscription';
  return {userPresent:userSnapshot.raw!==null,projectPresent:projectSnapshot.raw!==null,roles,
    authMode:mode==='pi-subscription'||mode==='api-key'?mode:'invalid',
    apiKeyConfigured:mode==='api-key'&&!!location.env.YOUR_GEAR_API_KEY?.trim()};
}
/** Local diagnostic is independent of model credentials and budgets. Optional catalog
 * check uses Pi's own subscription path, without prompts or paid API fallback. */
export async function diagnose(location:Environment,signal:AbortSignal,catalog?:()=>Promise<ModelCatalog<BasicModel>>){
  const checks:Check[]=[];
  const add=(id:string,status:Status,message:string,action?:string)=>checks.push({id,status,message,...(action?{action}:{})});
  const abort=()=>{if(signal.aborted)throw new Error('Diagnóstico cancelado.');};
  abort();
  add('node',supportedNode(location.nodeVersion??process.versions.node)?'ok':'error','Se requiere Node.js >=22.19.0.','Actualizar Node.js si no cumple la versión.');
  add('terminal',location.interactive?'ok':'warning',location.interactive?'Entrada y salidas interactivas.':'Terminal no interactiva: no se pueden conceder aprobaciones.','Usar una terminal real para tareas con gates.');
  let settings:ReturnType<typeof readDeveloperSettings>|undefined;
  try{
    settings=readDeveloperSettings(location);
    add('settings',settings.userPresent?'ok':'warning',settings.userPresent?'Preferencias de usuario legibles.':'Sin config.json del usuario; se usan defaults.',settings.userPresent?undefined:'your-gear setup');
    for(const role of settings.roles)add('model.'+role.role,role.status==='error'?'error':'ok',role.status==='error'?'Configuración efectiva no válida ('+role.failureCode+').':role.status==='automatic'?'Selección automática pendiente de catálogo.':'Preferencia configurada; disponibilidad no comprobada.',role.status==='error'?'your-gear config show':undefined);
    if(settings.authMode==='invalid')add('auth','error','Modo de autenticación no admitido.','Revisar YOUR_GEAR_AUTH_MODE.');
    else if(settings.authMode==='api-key')add('auth',settings.apiKeyConfigured?'ok':'error',settings.apiKeyConfigured?'API key presente (no verificada).':'Falta la API key explícita.','Configurar YOUR_GEAR_API_KEY solo en entorno seguro; no compartir.');
    else add('auth','not-checked','Suscripción Pi: no se ha consultado el login.','your-gear doctor --models o your-gear auth status');
  }catch{add('settings','error','Preferencias de usuario o proyecto ilegibles/inválidas.','Revisar .your-gear/config.json de ambos ámbitos; no se reparó automáticamente.');}
  try{readDeadlineMs(location.env.YOUR_GEAR_TIMEOUT_MS);readOperationLimits(location.env);add('limits','ok','Límites de operación válidos.');}
  catch{add('limits','error','Límites de operación inválidos.','Revisar YOUR_GEAR_TIMEOUT_MS, YOUR_GEAR_OPERATION_TIMEOUT_MS, YOUR_GEAR_MAX_MODEL_ATTEMPTS, YOUR_GEAR_MAX_RETRIES, YOUR_GEAR_RETRY_BASE_MS/CAP_MS y YOUR_GEAR_MAX_REPORTED_TOKENS.');}
  try{
    const enabled=location.env.YOUR_GEAR_TELEMETRY==='1',storage=location.env.YOUR_GEAR_TELEMETRY_STORAGE==='1';
    if(enabled&&storage)readStorageLimits(location.env);
    add('telemetry',storage&&!enabled?'warning':'ok',enabled?(storage?'Stream y almacenamiento opt-in.':'Solo stream opt-in.'):'Telemetría desactivada.',storage&&!enabled?'Activar también YOUR_GEAR_TELEMETRY=1 para persistir.':undefined);
  }catch{add('telemetry','error','Límites de almacenamiento inválidos.','Revisar YOUR_GEAR_TELEMETRY_MAX_RUNS y YOUR_GEAR_TELEMETRY_RETENTION_DAYS.');}
  try{
    const lock=workspaceLockStatus(location.cwd,location.agentDir);
    add('workspace',lock.status==='free'?'ok':'error',lock.status==='free'?'Workspace sin lock observado.':'Workspace ocupado o lock incierto.','your-gear workspace status; no liberar sin verificar.');
  }catch{add('workspace','error','No se pudo inspeccionar el lock.','your-gear workspace status');}
  let connectors:ReturnType<typeof listConnectors>|undefined;
  try{
    // Verify policy is readable before inventory; do not emit registry paths or command lines.
    policyFrom(readConfigSnapshot(location.agentDir,'connectors.json'));
    connectors=listConnectors(location.cwd,location.agentDir);
    // A registered name is local metadata; constrain the report shape.
    connectors={...connectors,mcp:{...connectors.mcp,servers:connectors.mcp.servers.filter(s=>s.name.length<=64).slice(0,128)}};
    for(const kind of ['memory','mcp','sdd','rag'] as const){
      const status=connectors[kind].status;
      add('connector.'+kind,status==='invalid'?'error':status==='configured'||status==='disabled'?'ok':'warning',
        status+' (solo configuración, no salud ni permiso).',status==='invalid'?'Revisar registro y política de usuario.':undefined);
    }
  }catch{add('connectors','error','Política/registro de conectores no inspeccionable.','Revisar connectors.json y registros de usuario.');}
  let availableModels:string[]|undefined;
  if(catalog){
    abort();
    if(settings?.authMode!=='pi-subscription')add('catalog','not-checked','El chequeo de catálogo de doctor admite solo suscripción Pi; no se inicia una API de pago.');
    else try{
      const runtime=await catalog();abort();
      const models=await availableSubscriptionModels(runtime);abort();
      availableModels=[...new Set(models.filter(m=>m.provider==='openai'&&safeLabel(m.id)).map(m=>m.id))].sort().slice(0,256);
      // Check against full catalog, not truncated display.
      const ids=new Set(models.map(m=>m.id));
      add('catalog',models.length?'ok':'error',models.length?'Catálogo compatible observado en Pi; no se ejecutó inferencia.':'Pi no reportó modelos compatibles.','your-gear models');
      for(const role of settings.roles)if(role.status!=='error'){
        const available=role.model===null?models.length>0:ids.has(role.model!);
        add('catalog.'+role.role,available?'ok':'error',available?'Preferencia presente en catálogo.':'Preferencia no disponible en catálogo.','your-gear config model '+role.role+' MODEL_ID');
      }
    }catch(error){abort();const code=describeFailure(error).code;
      add('catalog','error',code==='authentication-required'?'Pi no detectó suscripción ChatGPT activa.':'No se pudo consultar el catálogo de Pi.',code==='authentication-required'?'Abrí pi y usá /login → OpenAI → Sign in with ChatGPT.':'your-gear auth status; revisar instalación/sesión de Pi.');
    }
  }
  abort();
  return {schema:1 as const,scope:'configuration-diagnostic' as const,checks,settings,connectors,availableModels,
    summary:{errors:checks.filter(c=>c.status==='error').length,warnings:checks.filter(c=>c.status==='warning').length,notChecked:checks.filter(c=>c.status==='not-checked').length}};
}
export type DoctorReport=Awaited<ReturnType<typeof diagnose>>;
export function formatDoctor(report:DoctorReport){
  const labels={ok:'OK',warning:'AVISO',error:'ERROR','not-checked':'NO VERIFICADO'};
  const rows=report.checks.map(c=>'['+labels[c.status]+'] '+c.id+': '+c.message+(c.action?'\n  → '+c.action:''));
  if(report.settings)for(const role of report.settings.roles)if(role.status!=='error')
    rows.push('  '+role.role+': '+role.provider+'/'+(role.model??'(automático)')+' ['+role.modelSource+']');
  if(report.availableModels)rows.push('Modelos de catálogo: '+report.availableModels.join(', '));
  rows.push('Resumen: '+report.summary.errors+' errores, '+report.summary.warnings+' avisos, '+report.summary.notChecked+' no verificados.');
  return rows.join('\n');
}
