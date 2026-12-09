import {sections} from './settings-center.ts';
export type PaletteCommand=Readonly<{id:'chat'|'plan'|'history'|'recover'|'metrics'|'live'|'diagnostics'|'doctor'|'settings'|'wizard';label:string;section?:number}>;
export type PaletteState={query:string;index:number};
export const paletteCommands:readonly PaletteCommand[]=[
  {id:'chat',label:'/chat · Conversación'},
  {id:'plan',label:'/plan · Plan y verificación'},
  {id:'history',label:'/history · Historial de workflows'},
  {id:'recover',label:'/recover · Elegir tarea para recuperar'},
  {id:'live',label:'/session-metrics · Consumo y tiempos de esta sesión'},
  {id:'metrics',label:'/metrics · Telemetría histórica local'},
  {id:'diagnostics',label:'/diagnostics · Última solicitud y timeline'},
  {id:'doctor',label:'/doctor · Diagnóstico local'},
  {id:'wizard',label:'/wizard · Configuración guiada'},
  ...sections.map((section,index):PaletteCommand=>({id:'settings',label:'/settings · '+section.label,section:index})),
];
const normalize=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();
export function paletteMatches(query:string){
  const words=normalize(query.trim()).split(/\s+/).filter(Boolean);
  return paletteCommands.filter(command=>words.every(word=>normalize(command.label).includes(word)));
}
