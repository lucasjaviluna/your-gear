import {modelRoles,resolveModelPreference,resolveProviderPreference,resolveRoleProviderRestriction,readSettingsSources,readConfiguration,readModelConfiguration,type ModelRole,type PreferenceSource} from '../config.ts';
import {describeFailure} from '../reliability/failure.ts';
import {readOperationLimits} from '../reliability/operation-budget.ts';
import {readDeadlineMs} from '../reliability/deadline.ts';
import {workspaceLockStatus} from '../reliability/workspace-lock.ts';
import {listConnectors} from '../connectors/registry.ts';
import {inspectYtkComponent} from '../components/manager.ts';
import {inspectYtkMaintenance} from '../components/maintenance.ts';
import {connectorEnabled,connectorIdentifier,readConnectorPolicy,memoryWorkspacePolicy,memoryEnabled,type ConnectorKind} from '../connectors/policy.ts';
import {readStorageLimits} from '../telemetry/storage.ts';
import {availableSubscriptionModels,type BasicModel,type ModelCatalog} from '../model-selection.ts';
import {safeLabel} from './preferences.ts';
import {onboardingState} from './onboarding.ts';
import {readAuthPreference,resolveAuthPreference,validAuthProvider} from '../configuration/authentication.ts';
import {nativeCredentialStore} from '../configuration/credential-store.ts';
import {resolveRuntime} from '../configuration/service.ts';
import {resolveRuntimePreferences,type RuntimeRow} from '../configuration/runtime-settings.ts';

export type Environment={cwd:string;agentDir:string;env:NodeJS.ProcessEnv;interactive:boolean;nodeVersion?:string;platform?:string};
type Source=PreferenceSource;
type Status='ok'|'warning'|'error'|'not-checked';
type Check={id:string;status:Status;message:string;action?:string};
type RoleView={role:ModelRole;status:'configured'|'automatic'|'error';provider?:string;model?:string|null;
  providerSource?:Source;modelSource?:Source;restriction?:string|null;restrictionSource?:Source;failureCode?:ReturnType<typeof describeFailure>['code']};
function supportedNode(version:string){
  const m=/^(\d+)\.(\d+)\./.exec(version);
  return !!m&&(Number(m[1])>22||Number(m[1])===22&&Number(m[2])>=19);
}
export function readDeveloperSettings(location:Environment){
  const {user,project,merged,userPresent,projectPresent}=readSettingsSources(location.cwd,location.agentDir);
  const storedLabel=(value:string|undefined,max=128)=>value===undefined?null:safeLabel(value,max)?value:undefined;
  const storedView=(settings:typeof user)=>({provider:storedLabel(settings.provider,64),models:modelRoles.map(role=>({role,value:storedLabel(role==='default'?settings.model:settings.agents?.[role]?.model)})),roleProviders:modelRoles.filter(role=>role!=='default').map(role=>({role,value:storedLabel(settings.agents?.[role]?.provider,64)}))});
  const stored=storedView(user),projectStored=storedView(project);
  const provider=resolveProviderPreference(location.env,user,project);
  const providerCandidate={value:safeLabel(provider.value,64)?provider.value:null,source:provider.source};
  const auth=readAuthPreference(location.agentDir),authentication=resolveAuthPreference(location.env,auth);
  const credentialStore=nativeCredentialStore(location.platform as NodeJS.Platform|undefined,location.env);
  const pendingCredential=authentication.mode==='api-key'&&auth.mode==='api-key'&&!authentication.apiKeyConfigured&&!!credentialStore;
  const roles:RoleView[]=modelRoles.map(role=>{
    const restriction=resolveRoleProviderRestriction(role,user,project),model=resolveModelPreference(role,location.env,user,project);
    const details={provider:providerCandidate.value??undefined,providerSource:provider.source,model:storedLabel(model.value),modelSource:model.source,restriction:storedLabel(restriction.value,64),restrictionSource:restriction.source};
    try{
      const config=pendingCredential?readModelConfiguration(['diagnostic'],location.env,merged,role,auth):readConfiguration(['diagnostic'],location.env,merged,role,auth);
      if(!safeLabel(config.provider,64)||config.modelId!==undefined&&!safeLabel(config.modelId))
        return {role,...details,status:'error',failureCode:'invalid-configuration'};
      return {role,...details,status:config.modelId?'configured':'automatic',provider:config.provider,model:config.modelId??null};
    }catch(error){return {role,...details,status:'error',failureCode:describeFailure(error).code};}
  });
  return {userPresent,projectPresent,roles,stored,projectStored,providerCandidate,authentication,credentialStore:{backend:credentialStore?.backend??null,maxSecretBytes:credentialStore?.maxSecretBytes??null,status:credentialStore?'not-checked' as const:'unavailable' as const,pendingCredential},
    authMode:authentication.mode,apiKeyConfigured:authentication.apiKeyConfigured};
}
/** Local diagnostic is independent of model credentials and budgets. Optional catalog
 * check uses Pi's own subscription path, without prompts or paid API fallback. */
type ConnectorPreferenceView={kind:ConnectorKind;server?:string;workspace?:true;offer?:'bootstrap'|'checkpoints';stored:boolean|null;enabled:boolean;source:'user'|'default'|'global-deny'|'user-workspace'};
export function connectorPreferences(agentDir:string,observed:readonly string[]=[],cwd?:string):ConnectorPreferenceView[]{
  const policy=readConnectorPolicy(agentDir);
  const rows:ConnectorPreferenceView[]=(['memory','mcp','sdd','rag'] as const).map<ConnectorPreferenceView>(kind=>({kind,stored:policy[kind]??null,enabled:connectorEnabled(policy,kind),source:policy[kind]===undefined?'default':'user'}));
  if(cwd){
    rows.push({kind:'memory',workspace:true,...memoryWorkspacePolicy(policy,cwd)});
    const allowed=memoryEnabled(policy,cwd);
    for(const offer of ['bootstrap','checkpoints'] as const){const stored=(offer==='bootstrap'?policy.memoryBootstrap:policy.memoryCheckpoints)??null;
      rows.push({kind:'memory',offer,stored,enabled:allowed&&stored===true,source:!allowed?'global-deny':stored===null?'default':'user'});}
  }
  const names=[...new Set([...Object.keys(policy.mcpServers??{}),...observed])].filter(name=>connectorIdentifier(name)&&name.length<=64).sort().slice(0,128);
  for(const server of names){const stored=policy.mcpServers&&Object.hasOwn(policy.mcpServers,server)?policy.mcpServers[server]:null;
    rows.push({kind:'mcp',server,stored,enabled:connectorEnabled(policy,'mcp',server),source:policy.mcp===false?'global-deny':stored===null?'default':'user'});}
  return rows;
}
export async function diagnose(location:Environment,signal:AbortSignal,catalog?:()=>Promise<ModelCatalog<BasicModel>>,catalogMode:'subscription'|'api-static'='subscription'){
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
    else if(settings.authMode==='api-key')add('auth',settings.apiKeyConfigured?'ok':settings.credentialStore.pendingCredential?'not-checked':'error',settings.apiKeyConfigured?'API key presente (no verificada).':settings.credentialStore.pendingCredential?'Almacén OS no consultado; falta comprobar presencia.':'Falta credencial de entorno o almacén vinculado compatible.','Usá Settings → Autenticación → Credencial API para comprobar el almacén, o YOUR_GEAR_API_KEY en entorno seguro.');
    else add('auth','not-checked','Suscripción Pi: no se ha consultado el login.','your-gear doctor --models o your-gear auth status');
  }catch{add('settings','error','Preferencias de usuario o proyecto ilegibles/inválidas.','Revisar .your-gear/config.json de ambos ámbitos y authentication.json de usuario; no se reparó automáticamente.');}
  let runtime:readonly RuntimeRow[]|undefined;
  let runtimeEnv=resolveRuntimePreferences({},location.env).env;
  try{const resolved=resolveRuntime(location.agentDir,location.env);runtime=resolved.rows;runtimeEnv=resolved.env;add('runtime-settings','ok','Preferencias runtime de usuario legibles.');}
  catch{add('runtime-settings','error','Preferencias runtime de usuario inválidas o inseguras.','Revisar ~/.your-gear/runtime.json; no se reparó automáticamente.');}
  if(runtime?.some(row=>row.status==='invalid'&&(row.key==='tuiDefaultRoute'||row.key==='tuiMetricsWindow')))add('tui-defaults','warning','Preferencia TUI efectiva inválida; se usa el valor seguro predeterminado.','Revisá Settings y el override de entorno; no se modificaron preferencias.');
  try{readDeadlineMs(runtimeEnv.YOUR_GEAR_TIMEOUT_MS);readOperationLimits(runtimeEnv);add('limits','ok','Límites de operación válidos.');}
  catch{add('limits','error','Límites de operación inválidos.','Revisá Settings → Resiliencia y Tokens: valores efectivos, origen y ventana base/tope. Si prevalece un override YOUR_GEAR_*, corregilo o retiralo del entorno antes de ejecutar.');}
  try{
    const enabled=runtimeEnv.YOUR_GEAR_TELEMETRY==='1',storage=runtimeEnv.YOUR_GEAR_TELEMETRY_STORAGE==='1';
    if(enabled&&storage)readStorageLimits(runtimeEnv);
    add('telemetry',storage&&!enabled?'warning':'ok',enabled?(storage?'Stream y almacenamiento opt-in.':'Solo stream opt-in.'):'Telemetría desactivada.',storage&&!enabled?'Activar también YOUR_GEAR_TELEMETRY=1 para persistir.':undefined);
  }catch{add('telemetry','error','Límites de almacenamiento inválidos.','Revisar YOUR_GEAR_TELEMETRY_MAX_RUNS y YOUR_GEAR_TELEMETRY_RETENTION_DAYS.');}
  try{
    const lock=workspaceLockStatus(location.cwd,location.agentDir);
    add('workspace',lock.status==='free'?'ok':'error',lock.status==='free'?'Workspace sin lock observado.':'Workspace ocupado o lock incierto.','your-gear workspace status; no liberar sin verificar.');
  }catch{add('workspace','error','No se pudo inspeccionar el lock.','your-gear workspace status');}
  let connectors:ReturnType<typeof listConnectors>|undefined;
  try{
    // Inventory uses the same bounded policy and registry readers as preflight.
    connectors=listConnectors(location.cwd,location.agentDir);
    // A registered name is local metadata; constrain the report shape.
    connectors={...connectors,mcp:{...connectors.mcp,servers:connectors.mcp.servers.filter(s=>s.name.length<=64).slice(0,128)}};
    for(const kind of ['memory','mcp','sdd','rag'] as const){
      const status=connectors[kind].status;
      add('connector.'+kind,status==='invalid'?'error':status==='configured'||status==='disabled'?'ok':'warning',
        status+' (solo configuración, no salud ni permiso).',status==='invalid'?'Revisar registro y política de usuario.':undefined);
    }
  }catch{add('connectors','error','Política/registro de conectores no inspeccionable.','Revisar connectors.json y registros de usuario.');}
  const ytkComponent=inspectYtkComponent(location);
  add('component.ytk',ytkComponent.managed==='invalid'?'warning':'not-checked',
    'YTK: '+ytkComponent.managed+'; selección '+ytkComponent.selection+'; versión observada no verificada. Instalación gestionada bloqueada por confianza/compatibilidad.',
    'Settings → Agent Memory; no se inicia ni descarga YTK.');
  const ytkMaintenance=inspectYtkMaintenance(location,ytkComponent.managed);
  add('component.ytk.maintenance',ytkMaintenance.receipt==='invalid'||ytkMaintenance.receipt==='drift'||ytkMaintenance.receipt==='missing-receipt'?'warning':'not-checked',
    'Recibo local YTK: '+ytkMaintenance.receipt+'; coincidencia no acredita confianza. Actualizaciones no consultadas; mantenimiento bloqueado.');
  let connectorPolicy:ConnectorPreferenceView[]|undefined;
  try{connectorPolicy=connectorPreferences(location.agentDir,connectors?.mcp.servers.map(s=>s.name),location.cwd);}
  catch{/* invalid policy already reported by inventory */}
  let availableModels:string[]|undefined;
  let modelCatalog:{source:'pi-subscription'|'api-static';provider:string;verifiedAccess:boolean;total:number;truncated:boolean}|undefined;
  if(catalog&&catalogMode==='api-static'){
    abort();
    const provider=settings?.authentication.boundProvider??settings?.providerCandidate.value;
    if(settings?.authMode!=='api-key'||!validAuthProvider(provider))add('catalog','not-checked','Catálogo local API requiere modo API explícito y proveedor válido.');
    else try{
      const runtime=await catalog();abort();
      // No credential lookup, setRuntimeApiKey, getAvailable, model call or validation request.
      const ids=[...new Set(runtime.getModels(provider).filter(m=>m.provider===provider&&safeLabel(m.id)).map(m=>m.id))].sort();
      abort();availableModels=ids.slice(0,256);
      modelCatalog={source:'api-static',provider,verifiedAccess:false,total:ids.length,truncated:ids.length>availableModels.length};
      add('catalog',ids.length?'not-checked':'warning',ids.length?'Catálogo local del SDK para '+provider+'; acceso y facturación no verificados.':'El SDK no registra modelos para ese proveedor; revisá ID o configuración.');
      if(settings.providerCandidate.value!==provider)add('catalog.provider','warning','Proveedor efectivo distinto del vínculo API; configurá el proveedor general antes de ejecutar.','Settings → Modelos → Proveedor');
      const known=new Set(ids);
      for(const role of settings.roles){
        if(role.model===undefined||role.restriction&&role.restriction!==provider)continue;
        const present=role.model===null?ids.length>0:known.has(role.model);
        add('catalog.'+role.role,present?'not-checked':'warning',present?'Modelo registrado localmente; acceso API no verificado.':'Modelo no registrado en catálogo local; revisá selección.','your-gear config model '+role.role+' MODEL_ID');
      }
    }catch{abort();add('catalog','warning','No se pudo leer catálogo local del SDK; ingresá un ID técnico.');}
  }else if(catalog){
    abort();
    if(settings?.authMode!=='pi-subscription')add('catalog','not-checked','El chequeo de catálogo de doctor admite solo suscripción Pi; no se inicia una API de pago.');
    else try{
      const runtime=await catalog();abort();
      const models=await availableSubscriptionModels(runtime);abort();
      availableModels=[...new Set(models.filter(m=>m.provider==='openai'&&safeLabel(m.id)).map(m=>m.id))].sort().slice(0,256);
      // Check against full catalog, not truncated display.
      const ids=new Set(models.filter(m=>m.provider==='openai'&&safeLabel(m.id)).map(m=>m.id));
      modelCatalog={source:'pi-subscription',provider:'openai',verifiedAccess:false,total:ids.size,truncated:ids.size>availableModels.length};
      add('catalog',ids.size?'ok':'error',ids.size?'Catálogo compatible observado en Pi; no se ejecutó inferencia.':'Pi no reportó modelos compatibles.','your-gear models');
      for(const role of settings.roles)if(role.status!=='error'){
        const available=role.model===null?ids.size>0:ids.has(role.model!);
        add('catalog.'+role.role,available?'ok':'error',available?'Preferencia presente en catálogo.':'Preferencia no disponible en catálogo.','your-gear config model '+role.role+' MODEL_ID');
      }
    }catch(error){abort();const code=describeFailure(error).code;
      add('catalog','error',code==='authentication-required'?'Pi no detectó suscripción ChatGPT activa.':'No se pudo consultar el catálogo de Pi.',code==='authentication-required'?'Abrí pi y usá /login → OpenAI → Sign in with ChatGPT.':'your-gear auth status; revisar instalación/sesión de Pi.');
    }
  }
  abort();
  return {schema:1 as const,scope:'configuration-diagnostic' as const,checks,settings,connectors,ytkComponent,ytkMaintenance,connectorPolicy,availableModels,modelCatalog,runtime,onboarding:onboardingState(location.agentDir),
    summary:{errors:checks.filter(c=>c.status==='error').length,warnings:checks.filter(c=>c.status==='warning').length,notChecked:checks.filter(c=>c.status==='not-checked').length}};
}
export type DoctorReport=Awaited<ReturnType<typeof diagnose>>;
export function formatDoctor(report:DoctorReport){
  const labels={ok:'OK',warning:'AVISO',error:'ERROR','not-checked':'NO VERIFICADO'};
  const rows=report.checks.map(c=>'['+labels[c.status]+'] '+c.id+': '+c.message+(c.action?'\n  → '+c.action:''));
  if(report.settings)for(const role of report.settings.roles)if(role.status!=='error')
    rows.push('  '+role.role+': '+role.provider+'/'+(role.model??'(automático)')+' ['+role.modelSource+']');
  if(report.availableModels)rows.push('Modelos de catálogo '+(report.modelCatalog?.source??'Pi')+' ('+(report.modelCatalog?.provider??'openai')+', sin verificar inferencia): '+report.availableModels.join(', '));
  rows.push('Resumen: '+report.summary.errors+' errores, '+report.summary.warnings+' avisos, '+report.summary.notChecked+' no verificados.');
  return rows.join('\n');
}
