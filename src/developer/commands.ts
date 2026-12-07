import {maintainYtk,maintenanceActions,type MaintenanceAction} from '../components/lifecycle.ts';
import {registerYtk,probeRegisteredYtk} from '../components/memory-registration.ts';
import {installYtk,type InstallPhase} from '../components/install.ts';
import {modelRoles,resolveProviderPreference,type ModelRole,type FileSettings} from '../config.ts';
import {connectorIdentifier,connectorEnabled,editMemoryWorkspace,memoryWorkspacePolicy,memoryEnabled,memoryWorkspaceKey,type ConnectorKind,type ConnectorPolicy} from '../connectors/policy.ts';
import {readConfigSnapshot,settingsFrom,policyFrom,commitPreference,checkNotCancelled,safeLabel,assertSettingsLabels} from './preferences.ts';
import {diagnose,formatDoctor,readDeveloperSettings,type Environment} from './doctor.ts';
import type {BasicModel,ModelCatalog} from '../model-selection.ts';
import {editRetryWindow,editRuntimeFile,isRuntimeKey,parseRuntimeFile} from '../configuration/runtime-settings.ts';
import {resolveRuntime} from '../configuration/service.ts';
import {editProjectPreference,portablePreferences} from './portable-preferences.ts';
import {configurationSchema} from '../configuration/catalog.ts';
import {validSecret,MAX_SECRET,type CredentialStore} from '../configuration/credential-store.ts';
import {readAuthPreference,parseAuthPreference,resolveAuthPreference,assertAuthProvider,validAuthProvider,type AuthPreference} from '../configuration/authentication.ts';

const usage=()=>new Error('Uso: your-gear setup [--preview|--automatic|--model MODEL_ID] | doctor [--models|--api-catalog] [--json] | config show | config schema | config project model|provider|role-provider ... | config portable export|preview|import | config runtime KEY VALUE|--inherit | config retry-window BASE CAP | config model ROLE MODEL_ID|--inherit | config provider PROVIDER|--inherit | config role-provider ROLE PROVIDER|--inherit | config auth pi-subscription|api-key|--inherit [PROVIDER] | config credential check|set|remove [PROVIDER] | config connector memory|mcp|sdd|rag on|off|--inherit [MCP_NAME] | config connector memory on|off|--inherit --workspace | config connector memoryBootstrap|memoryCheckpoints on|off|--inherit');
type Ports=Environment&{signal:AbortSignal;onComponentPhase?:(phase:InstallPhase)=>void;approve:(description:string)=>Promise<boolean>;ask:(description:string)=>Promise<string>;
  askSecret?:(description:string)=>Promise<string>;credentialStore?:CredentialStore;
  catalog?:()=>Promise<ModelCatalog<BasicModel>>;apiCatalog?:()=>Promise<ModelCatalog<BasicModel>>};
type Result={output:unknown;exitCode:number;text?:boolean};
const guide=[
  'Instalación local: Node.js >=22.19.0; desde el repositorio npm ci y npm run build; npm pack e instalar el .tgz con npm install -g.',
  'Suscripción: iniciar Pi, /login → OpenAI → Sign in with ChatGPT. No copiar tokens ni credenciales.',
  'API key: elegí modo y proveedor API explícitamente (Settings/Autenticación), guardá la clave en el almacén OS o usá entorno explícito. No se guarda en preferencias.',
  'Consultar catálogo con your-gear models o your-gear doctor --models; seleccionar modelos con your-gear config model ROLE MODEL_ID.',
  'Consultar your-gear config show, your-gear doctor y your-gear connectors list. Los conectores requieren registro y aprobaciones propias.',
  'Prueba inicial elegida por el usuario: your-gear "Respondé hola y no uses herramientas".',
];
function userProvider(env:NodeJS.ProcessEnv,auth:AuthPreference={schema:1}){
  const mode=resolveAuthPreference(env,auth).mode;
  const provider=env.YOUR_GEAR_PROVIDER?.trim()||(mode==='api-key'&&auth.mode==='api-key'?auth.provider:'openai');
  if(!safeLabel(provider,64)||mode!=='pi-subscription'&&mode!=='api-key'||mode==='pi-subscription'&&provider!=='openai')
    throw new Error('Proveedor/modo de autenticación inválido. Revisá las variables YOUR_GEAR_PROVIDER y YOUR_GEAR_AUTH_MODE.');
  assertAuthProvider(auth,mode,provider);
  return provider;
}
async function setup(args:readonly string[],ports:Ports):Promise<Result>{
  const explicitModel=args.length===2&&args[0]==='--model'&&safeLabel(args[1]);
  const automatic=args.length===1&&args[0]==='--automatic';
  const preview=args.length===1&&args[0]==='--preview';
  if(args.length&&!preview&&!automatic&&!explicitModel)throw usage();
  const before=readConfigSnapshot(ports.agentDir,'config.json');
  if(before.raw!==null){
    settingsFrom(before);
    return {output:{status:'already-configured',next:guide},exitCode:0};
  }
  const preferences:FileSettings={provider:userProvider(ports.env,readAuthPreference(ports.agentDir))};
  if(preview)return {output:{status:'preview',preferences,next:guide},exitCode:0};
  if(!ports.interactive)throw new Error('Setup requiere terminal interactiva. Usá setup --preview para consultar sin escribir.');
  const answer=explicitModel?args[1]:automatic?'':await ports.ask('Configuración de Your Gear (sin iniciar modelos). Modelo predeterminado opcional; Enter para selección automática desde el catálogo: ');
  checkNotCancelled(ports.signal);
  const model=answer.trim();
  if(model){
    if(!safeLabel(model))throw new Error('Identificador de modelo inválido.');
    preferences.model=model;
  }
  const status=await commitPreference({...ports,name:'config.json',before,next:preferences});
  return {output:{status,preferences,next:guide},exitCode:status==='rejected'?1:0};
}
function editRoleSetting(settings:FileSettings,role:ModelRole,value:string,field:'model'|'provider'):FileSettings{
  const next:FileSettings=structuredClone(settings);
  if(role==='default'){
    if(value==='--inherit')delete next[field];else next[field]=value;
  }else{
    const agents=next.agents??{},entry={...agents[role]};
    if(value==='--inherit')delete entry[field];else entry[field]=value;
    if(Object.keys(entry).length)agents[role]=entry;else delete agents[role];
    if(Object.keys(agents).length)next.agents=agents;else delete next.agents;
  }
  return next;
}
async function config(args:readonly string[],ports:Ports):Promise<Result>{
  if(args.length===1&&args[0]==='schema')return {output:configurationSchema(),exitCode:0};
  if(args.length===1&&args[0]==='show'){
    // One snapshot for effective settings and diagnostics; malformed config remains diagnosable.
    const report=await diagnose(ports,ports.signal);
    return {output:{settings:report.settings??null,connectors:report.connectors??null,connectorPolicy:report.connectorPolicy??null,runtime:report.runtime??null,checks:report.checks},exitCode:report.summary.errors?1:0};
  }
  if(args[0]==='project'){
    const output=await editProjectPreference(ports,args.slice(1));
    return {output,exitCode:output.status==='rejected'?1:0};
  }
  if(args[0]==='portable'){
    if(args.length!==2||!['export','preview','import'].includes(args[1]))throw usage();
    const output=await portablePreferences(ports,args[1]);
    return {output,exitCode:output.status==='rejected'?1:0};
  }
  if(args[0]==='credential'){
    const operation=args[1],requested=args[2];
    if(!['check','set','remove'].includes(operation)||args.length!==2&&!(operation==='remove'&&args.length===3&&validAuthProvider(requested)))throw usage();
    if(!ports.interactive)throw new Error('Credenciales requieren terminal interactiva.');
    const auth=readAuthPreference(ports.agentDir);
    const provider=requested??(auth.mode==='api-key'?auth.provider:undefined);
    if(!provider)throw new Error('Elegí primero un modo API vinculado a un proveedor. Para retirar una clave anterior indicá PROVIDER.');
    const store=ports.credentialStore;
    if(!store)throw new Error('Almacén seguro no disponible en este sistema. No se guarda en texto plano; usá YOUR_GEAR_API_KEY por entorno seguro.');
    if(operation==='set'&&!ports.askSecret)throw new Error('Abrí Settings en la TUI para ingresar una credencial oculta.');
    if(operation==='check'){
      let secret:string;
      try{secret=await store.lookup(provider,ports.signal);}catch{throw new Error('No se pudo consultar la credencial segura.');}
      checkNotCancelled(ports.signal);
      if(!validSecret(secret))throw new Error('Credencial no disponible.');
      return {output:{status:'present',provider,backend:store.backend,verified:false},exitCode:0};
    }
    if(!await ports.approve((operation==='set'?'Guardar o reemplazar':'Solicitar eliminación de')+' credencial API para '+provider+' en '+store.backend+'. No muestra claves, no inicia inferencia y no cambia modo de autenticación.'))
      return {output:{status:'rejected',provider},exitCode:1};
    checkNotCancelled(ports.signal);
    if(operation==='set'){
      const secret=await ports.askSecret!('Ingresá la nueva clave API de '+provider+' (entrada oculta; máx. '+(store.maxSecretBytes??MAX_SECRET)+' caracteres; Esc cancela).');
      checkNotCancelled(ports.signal);
      if(!validSecret(secret)||secret.length>(store.maxSecretBytes??MAX_SECRET))throw new Error('Credencial vacía, inválida o superior al límite del almacén; no se guardó.');
      // Revalidate the user binding after a potentially long interaction.
      const current=readAuthPreference(ports.agentDir);
      if(current.mode!=='api-key'||current.provider!==provider)throw new Error('Cambió el vínculo API; no se guardó la credencial.');
      try{await store.save(provider,secret,ports.signal);}catch{throw new Error('No se pudo guardar la credencial segura; verificá el gestor del sistema.');}
      checkNotCancelled(ports.signal);
      return {output:{status:'stored',provider,backend:store.backend,verified:false},exitCode:0};
    }
    try{await store.clear(provider,ports.signal);}catch{throw new Error('No se pudo retirar la credencial segura; verificá el gestor del sistema.');}
    checkNotCancelled(ports.signal);
    return {output:{status:'clear-requested',provider,backend:store.backend,note:'Verificá el gestor del sistema; los elementos bloqueados pueden permanecer.'},exitCode:0};
  }
  if(args[0]==='auth'){
    const mode=args[1],requested=args[2];
    if(!['pi-subscription','api-key','--inherit'].includes(mode)||args.length!==2&&!(args.length===3&&mode==='api-key'&&validAuthProvider(requested)))throw usage();
    const before=readConfigSnapshot(ports.agentDir,'authentication.json');
    if(before.raw!==null)parseAuthPreference(before.raw);
    let next:AuthPreference={schema:1};
    if(mode==='pi-subscription')next={schema:1,mode};
    if(mode==='api-key'){
      // Never derive consent from a repository's config.json.
      const user=settingsFrom(readConfigSnapshot(ports.agentDir,'config.json'));
      const prior:AuthPreference=before.raw===null?{schema:1}:parseAuthPreference(before.raw);
      const provider=requested??(prior.mode==='api-key'?prior.provider:resolveProviderPreference(ports.env,user).value);
      if(!validAuthProvider(provider))throw new Error('Proveedor API inválido. Elegí un proveedor de usuario válido.');
      const priorProvider=prior.mode==='api-key'?prior.provider:resolveProviderPreference(ports.env,user).value;
      if(priorProvider!==provider&&ports.env.YOUR_GEAR_API_KEY?.trim())
        throw new Error('Retirá el override YOUR_GEAR_API_KEY antes de cambiar el vínculo API; no se reutiliza una clave de entorno entre proveedores.');
      next={schema:1,mode,provider};
    }
    const status=await commitPreference({...ports,name:'authentication.json',before,next});
    let effective:ReturnType<typeof resolveAuthPreference>|undefined;
    try{effective=resolveAuthPreference(ports.env,readAuthPreference(ports.agentDir));}catch{/* doctor can explain concurrent changes */}
    return {output:{status,effective,note:'API key: entorno o almacén seguro vinculado; esta acción no guarda ni verifica claves. API facturable solo por selección explícita. Configurar proveedor/modelos compatibles.'},exitCode:status==='rejected'?1:0};
  }
  if(args[0]==='retry-window'){
    if(args.length!==3)throw usage();
    const before=readConfigSnapshot(ports.agentDir,'runtime.json');
    const file=before.raw===null?{schema:1 as const,values:{}}:parseRuntimeFile(before.raw);
    const next=editRetryWindow(file,args[1],args[2]);
    const status=await commitPreference({...ports,name:'runtime.json',before,next});
    let effective;
    if(status!=='rejected')try{effective=resolveRuntime(ports.agentDir,ports.env).rows.filter(row=>row.key==='retryBaseMs'||row.key==='retryCapMs');}catch{/* doctor can explain */}
    return {output:{status,key:'retryWindow',effective,note:'Ventana guardada en una transacción; entorno prevalece. Se aplica al próximo run.'},exitCode:status==='rejected'?1:0};
  }
  if(args[0]==='runtime'){
    if(args.length!==3||!isRuntimeKey(args[1]))throw usage();
    const key=args[1],before=readConfigSnapshot(ports.agentDir,'runtime.json');
    const file=before.raw===null?{schema:1 as const,values:{}}:parseRuntimeFile(before.raw);
    const next=editRuntimeFile(file,key,args[2]);
    const status=await commitPreference({...ports,name:'runtime.json',before,next});
    let effective;
    if(status!=='rejected')try{effective=resolveRuntime(ports.agentDir,ports.env).rows.find(row=>row.key===key);}catch{/* doctor can explain */}
    return {output:{status,key,effective,note:'Preferencia de usuario; entorno explícito prevalece. Se aplica a próxima ejecución o próxima apertura TUI.'},exitCode:status==='rejected'?1:0};
  }
  if(args[0]==='model'||args[0]==='provider'||args[0]==='role-provider'){
    const before=readConfigSnapshot(ports.agentDir,'config.json'),settings=settingsFrom(before);
    assertSettingsLabels(settings);
    let next:FileSettings;
    if(args[0]==='model'){
      if(args.length!==3||!modelRoles.includes(args[1] as ModelRole)||(args[2]!=='--inherit'&&!safeLabel(args[2])))throw usage();
      next=editRoleSetting(settings,args[1] as ModelRole,args[2],'model');
    }else if(args[0]==='role-provider'){
      const role=args[1] as ModelRole,value=args[2];
      if(args.length!==3||role==='default'||!modelRoles.includes(role)||value!=='--inherit'&&!validAuthProvider(value))throw usage();
      if(value!=='--inherit'){
        const provider=userProvider({...ports.env,YOUR_GEAR_PROVIDER:resolveProviderPreference(ports.env,settings).value},readAuthPreference(ports.agentDir));
        if(value!==provider)throw new Error('La restricción del rol debe coincidir con el proveedor general autorizado. No se cambia autenticación por agente.');
      }
      next=editRoleSetting(settings,role,value,'provider');
    }else{
      if(args.length!==2||args[1]!=='--inherit'&&!validAuthProvider(args[1]))throw usage();
      if(args[1]==='--inherit')next=editRoleSetting(settings,'default','--inherit','provider');
      else{
        userProvider({...ports.env,YOUR_GEAR_PROVIDER:args[1]},readAuthPreference(ports.agentDir));
        if(Object.values(settings.agents??{}).some(role=>role.provider!==undefined&&role.provider.trim()!==args[1]))
          throw new Error('El proveedor propuesto contradice preferencias de agentes existentes. Heredá las restricciones de roles incompatibles desde Settings antes de cambiarlo.');
        next={...settings,provider:args[1]};
      }
    }
    const status=await commitPreference({...ports,name:'config.json',before,next});
    // Do not make a committed update appear failed due to a concurrent project change.
    let effective:ReturnType<typeof readDeveloperSettings>|undefined;
    if(status!=='rejected')try{effective=readDeveloperSettings(ports);}catch{/* doctor can explain */}
    return {output:{status,effective,next:'your-gear doctor --models (Pi) o --api-catalog (API, local)',note:'Preferencias de usuario; proyecto/entorno pueden prevalecer. No se ha comprobado disponibilidad ni cambiado autenticación.'},exitCode:status==='rejected'?1:0};
  }
  if(args[0]==='connector'){
    if(args.length===3&&['memoryBootstrap','memoryCheckpoints'].includes(args[1])&&['on','off','--inherit'].includes(args[2])){
      const key=args[1] as 'memoryBootstrap'|'memoryCheckpoints',before=readConfigSnapshot(ports.agentDir,'connectors.json'),policy=policyFrom(before);
      const updated={...policy};if(args[2]==='--inherit')delete updated[key];else updated[key]=args[2]==='on';
      const status=await commitPreference({...ports,name:'connectors.json',before,next:updated});
      return {output:{status,preference:key,note:'Solo ofrece operaciones con aprobaciones separadas; no concede permiso ni cambia la política de memoria.'},exitCode:status==='rejected'?1:0};
    }
    const kind=args[1] as ConnectorKind,name=args[3],flag=args[2];
    if(kind==='memory'&&name==='--workspace'&&args.length===4&&['on','off','--inherit'].includes(flag)){
      const key=memoryWorkspaceKey(ports.cwd);
      const before=readConfigSnapshot(ports.agentDir,'connectors.json'),policy=policyFrom(before);
      const next=editMemoryWorkspace(policy,ports.cwd,flag as 'on'|'off'|'--inherit');
      const status=await commitPreference({...ports,name:'connectors.json',before,next,approve:async description=>{
        const accepted=await ports.approve('Política de memoria del workspace actual (no modifica base ni registro).\n'+JSON.stringify({workspace:ports.cwd,key})+'\n'+description);
        if(accepted&&memoryWorkspaceKey(ports.cwd)!==key)throw new Error('El workspace cambió durante la aprobación.');
        return accepted;
      }});
      return {output:{status,kind:'memory',scope:'workspace',...memoryWorkspacePolicy(status==='rejected'?policy:next,ports.cwd),note:'Aplica a la próxima solicitud; denegación global prevalece. No inicia YTK ni modifica su base o registro.'},exitCode:status==='rejected'?1:0};
    }
    if(!['memory','mcp','sdd','rag'].includes(kind)||!['on','off','--inherit'].includes(flag)||args.length!==3&&args.length!==4||
      args.length===4&&(kind!=='mcp'||!connectorIdentifier(name)||name.length>64))throw usage();
    const before=readConfigSnapshot(ports.agentDir,'connectors.json'),policy=policyFrom(before);
    let next:ConnectorPolicy;
    if(flag==='--inherit'){
      if(name){const servers={...policy.mcpServers};delete servers[name];const {mcpServers:_,...rest}=policy;next=Object.keys(servers).length?{...rest,mcpServers:servers}:rest;}
      else{const {[kind]:_,...rest}=policy;next=rest;}
    }else next=name?{...policy,mcpServers:{...policy.mcpServers,[name]:flag==='on'}}:{...policy,[kind]:flag==='on'};
    const status=await commitPreference({...ports,name:'connectors.json',before,next});
    return {output:{status,kind,...(name?{name}:{}),enabled:connectorEnabled(status==='rejected'?policy:next,kind,name),...(kind==='memory'?{workspaceEnabled:memoryEnabled(status==='rejected'?policy:next,ports.cwd)}:{}),
      note:'Solo elegibilidad; no se inicia, registra ni autoriza un conector. RAG es laboratorio sintético.',next:'your-gear connectors list'},exitCode:status==='rejected'?1:0};
  }
  throw usage();
}
export const developerCommand=(args:readonly string[])=>['setup','doctor','config','component'].includes(args[0]);
export async function runDeveloperCommand(args:readonly string[],ports:Ports):Promise<Result>{
  checkNotCancelled(ports.signal);
  if(args[0]==='component'){
    if(args.length!==3||args[2]!=='ytk-memory')throw new Error('Uso: your-gear component ACTION ytk-memory');
    if(maintenanceActions.includes(args[1] as MaintenanceAction)){
      const output=await maintainYtk(args[1] as MaintenanceAction,ports);
      return {output,exitCode:output.status==='blocked'||output.status==='rejected'?1:0};
    }
    if(!['install','register','probe'].includes(args[1]))throw new Error('Acción de componente no admitida.');
    if(args[1]==='register'){const output=await registerYtk(ports);return {output,exitCode:output.status==='registered'?0:1};}
    if(args[1]==='probe'){const output=await probeRegisteredYtk(ports);return {output,exitCode:output.status==='available'?0:1};}
    const output=await installYtk({...ports,onPhase:ports.onComponentPhase});
    return {output,exitCode:output.status==='installed'?0:1};
  }
  if(args[0]==='setup')return setup(args.slice(1),ports);
  if(args[0]==='config')return config(args.slice(1),ports);
  if(args[0]==='doctor'){
    const flags=args.slice(1);
    if(flags.some(f=>f!=='--models'&&f!=='--api-catalog'&&f!=='--json')||new Set(flags).size!==flags.length||flags.includes('--models')&&flags.includes('--api-catalog'))throw usage();
    const api=flags.includes('--api-catalog');
    const factory=api?ports.apiCatalog:flags.includes('--models')?ports.catalog:undefined;
    if((api||flags.includes('--models'))&&!factory)throw new Error('Catálogo Pi no disponible.');
    const report=await diagnose(ports,ports.signal,factory,api?'api-static':'subscription');
    return {output:flags.includes('--json')?report:formatDoctor(report),text:!flags.includes('--json'),exitCode:report.summary.errors?1:0};
  }
  throw usage();
}
