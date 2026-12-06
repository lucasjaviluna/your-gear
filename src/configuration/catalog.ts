import {runtimeKeys,runtimeSchema} from './runtime-settings.ts';
import {modelRoles,roleModelEnv} from '../config.ts';

type Entry=Readonly<{id:string;group:'models'|'auth'|'runtime'|'connectors'|'execution'|'external';label:string;
  scope:'user'|'user/project'|'workspace-registration'|'invocation'|'external';source:string;apply:'next-run'|'next-tui'|'explicit-selection'|'external';
  sensitivity:'non-secret'|'private'|'secret';kind:string;default:unknown;description:string;env?:string;file?:string;
  editor:'runtime'|'model'|'provider'|'connector'|'auth'|'credential'|'external'|'planned'|'invocation';constraints?:unknown}>;

/** Metadata only: never reads environment, config files, secrets, registry
 * paths or model catalogs. A descriptor is not a grant or a runtime value. */
export function configurationSchema(){
  const entries:Entry[]=[
    {id:'provider',group:'models',label:'Proveedor',scope:'user/project',source:'environment > project > user > default',apply:'next-run',sensitivity:'non-secret',kind:'identifier',default:'openai',env:'YOUR_GEAR_PROVIDER',file:'config.json',editor:'provider',description:'Proveedor efectivo; el modo de autenticación limita los admitidos.'},
    ...modelRoles.map((role):Entry=>({id:'model.'+role,group:'models',label:'Modelo '+role,scope:'user/project',source:role==='default'?'environment > project > user > default':'environment-role > environment > project-role > user-role > project > user > default',apply:'next-run',sensitivity:'non-secret',kind:'identifier',default:null,env:roleModelEnv(role)??'YOUR_GEAR_MODEL',file:'config.json',editor:'model',description:'Selección de modelo, null significa automático si no hereda otro valor.'})),
    ...modelRoles.filter(role=>role!=='default').map((role):Entry=>({id:'provider.'+role,group:'models',label:'Proveedor del rol '+role,scope:'user/project',source:'project-role > user-role',apply:'next-run',sensitivity:'non-secret',kind:'identifier',default:null,file:'config.json',editor:'planned',description:'Restricción de proveedor del rol: debe coincidir con el proveedor efectivo.'})),
    {id:'auth.mode',group:'auth',label:'Modo de autenticación',scope:'user',source:'environment > user > default',apply:'next-run',sensitivity:'non-secret',kind:'enum',default:'pi-subscription',env:'YOUR_GEAR_AUTH_MODE',file:'authentication.json',constraints:['pi-subscription','api-key'],editor:'auth',description:'API facturable solo por elección explícita vinculada al proveedor; suscripción limitada a OpenAI. Credencial externa.'},
    {id:'auth.apiKey',group:'auth',label:'Credencial API',scope:'external',source:'environment > OS store (bound provider)',apply:'next-run',sensitivity:'secret',kind:'credential',default:null,env:'YOUR_GEAR_API_KEY',editor:'credential',description:'Comprobar, guardar/reemplazar o retirar en almacén OS compatible. Entrada oculta, no texto plano. Linux Secret Service inicial; Windows/macOS pendientes.'},
    {id:'auth.pi',group:'auth',label:'Login Pi',scope:'external',source:'Pi OAuth autorizado',apply:'external',sensitivity:'secret',kind:'credential',default:null,editor:'external',description:'Delegar login y catálogo a Pi; no copiar tokens.'},
    ...runtimeKeys.map((key):Entry=>{const field=runtimeSchema[key];return {id:'runtime.'+key,group:'runtime',label:field.label,scope:'user',source:'environment > user > default',apply:field.apply,sensitivity:'non-secret',kind:field.kind,default:field.default,env:field.env,file:'runtime.json',editor:'runtime',description:field.description,constraints:field.kind==='integer'?{min:field.min,max:field.max,unit:field.unit}:field.kind==='title'?{maxLength:field.maxLength}:undefined};}),
    ...(['memory','mcp','sdd','rag'] as const).map((kind):Entry=>({id:'connector.'+kind,group:'connectors',label:'Elegibilidad '+kind,scope:'user',source:'user > default',apply:'next-run',sensitivity:'non-secret',kind:'boolean',default:kind!=='rag',file:'connectors.json',editor:'connector',description:kind==='rag'?'Laboratorio sintético, deny-by-default. No autoriza RAG productivo.':'Solo elegibilidad; no inicia ni autoriza una conexión.'})),
    {id:'connector.mcpServers',group:'connectors',label:'Elegibilidad por servidor MCP',scope:'user',source:'global deny > user server > default',apply:'next-run',sensitivity:'private',kind:'map',default:{},file:'connectors.json',editor:'connector',description:'La denegación global siempre prevalece.'},
    {id:'registry.memory',group:'connectors',label:'Registro YTK',scope:'workspace-registration',source:'user registry, canonical workspace',apply:'next-run',sensitivity:'private',kind:'registration',default:null,file:'memory.json',editor:'planned',constraints:{fields:['provider','command','project','database','area'],provider:'ytk'},description:'Ejecutable y base existentes, rutas absolutas; no crea ni inicia YTK.'},
    {id:'registry.mcp',group:'connectors',label:'Registro MCP',scope:'user',source:'user registry',apply:'next-run',sensitivity:'private',kind:'registration',default:null,file:'mcp.json',editor:'planned',constraints:{fields:['command','args','tools']},description:'Nombre de servidor, ejecutable absoluto, argumentos y allowlist de herramientas.'},
    {id:'registry.rag',group:'connectors',label:'Registro RAG de laboratorio',scope:'workspace-registration',source:'user registry, canonical workspace',apply:'next-run',sensitivity:'private',kind:'registration',default:null,file:'rag.json',editor:'planned',constraints:{fields:['provider','origin','syntheticOnly'],provider:'rag-platform-dev',syntheticOnly:true},description:'HTTP literal loopback, solo datos sintéticos.'},
    {id:'external.noColor',group:'external',label:'NO_COLOR',scope:'external',source:'environment presence',apply:'next-tui',sensitivity:'non-secret',kind:'presence',default:false,env:'NO_COLOR',editor:'external',description:'Prevalece sobre color TUI.'},
    {id:'external.term',group:'external',label:'Terminal',scope:'external',source:'environment',apply:'next-tui',sensitivity:'non-secret',kind:'string',default:null,env:'TERM',editor:'external',description:'TERM=dumb impide TUI interactiva.'},
    {id:'external.piTuiLog',group:'external',label:'Log Pi TUI',scope:'external',source:'environment',apply:'next-tui',sensitivity:'private',kind:'presence',default:false,env:'PI_TUI_WRITE_LOG',editor:'external',description:'Debe estar desactivado; no se permite registrar contenido de sesión por este mecanismo.'},
  ];
  const invocation=(id:string,label:string,flags:string[],description:string):Entry=>({id,group:'execution',label,scope:'invocation',source:'explicit invocation',apply:'explicit-selection',sensitivity:'private',kind:'selection',default:null,editor:'invocation',constraints:flags,description});
  entries.push(
    invocation('execution.route','Ruta de ejecución',['--auto','--analyze-only','--review-route','--plan','--run-task','openspec run'],'La selección de ruta no concede permisos; direct es el default.'),
    invocation('execution.session','Sesión',['--persist','--continue'],'Persistencia explícita o sesión nueva; no confundir con memoria YTK.'),
    invocation('execution.context','Contexto',['--context','--context-budget','--context-only'],'Contexto y presupuesto de bytes por solicitud.'),
    invocation('execution.memory','Memoria',['--memory','--recall','--bootstrap','memory capture','--recover'],'Selección explícita actual; políticas automáticas corresponden a 9.D.5.E.'),
    invocation('execution.rag','RAG',['--rag-dev'],'Solo laboratorio; no combinar con recall técnico.'),
    invocation('execution.tools','Herramientas',['--skill','--mcp'],'Selección explícita, mantiene gates.'),
    invocation('execution.sdd','OpenSpec',['--openspec-script','--change','--write-file','openspec inspect','openspec review','openspec plan','openspec run'],'Script y change explícitos; scope y evidencia no se convierten en defaults con autoridad.'),
    invocation('execution.evidence','Pruebas y journal',['--verify-test','--record','--recover'],'Evidencia explícita, registro y recuperación con revisión.'),
    invocation('execution.telemetry','Consulta/exportación',['telemetry inspect','telemetry list','telemetry show','telemetry report','telemetry prune','telemetry export','--days','--endpoint'],'Exportación externa requiere destino y aprobación explícitos.'),
    invocation('execution.tui','Inicio TUI',['tui --preview','tui --auto','tui --plan','tui --run-task'],'Modo de inicio y flags de la tarea, no configura nuevos permisos.')
  );
  return {schema:1 as const,scope:'configuration-schema' as const,entries};
}
