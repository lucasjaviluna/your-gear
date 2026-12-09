import type {DoctorReport} from '../developer/doctor.ts';
import type {WizardState} from './wizard.ts';
import {wizardChoices} from './wizard.ts';
import {ytkInstallBlockReason} from '../components/install.ts';
import {approvedStorageRelease} from '../components/storage-native.ts';
export type WizardAction=Readonly<{id:'next'|'back'|'skip'|'diagnose'|'catalog'|'pi'|'api'|'provider'|'credential'|'manual'|'model'|'install'|'register'|'probe'|'memory-on'|'memory-off'|'settings';label:string;modelIndex?:number}>;
const action=(id:WizardAction['id'],label:string):WizardAction=>({id,label});
const back=action('back','Volver');
const skip=action('skip','Salir al chat sin cambios adicionales');
const diagnose=action('diagnose','Actualizar diagnóstico local');
export function wizardMenu(w:WizardState,d?:DoctorReport):WizardAction[]{
  if(w.step==='welcome')return [action('next','Comenzar configuración'),diagnose,skip];
  if(w.step==='auth'){
    if(w.providerEditing)return [action('next','Revisar proveedor escrito'),back,skip];
    return [action('next','Continuar con autenticación actual'),action('pi','Usar suscripción Pi / ChatGPT'),action('api','Usar API facturable'),
      action('provider','Vincular proveedor API'),action('credential','Guardar clave en almacén seguro'),action('catalog','Consultar catálogo disponible'),diagnose,back,skip];
  }
  if(w.step==='model'){
    if(w.manual)return [action('next','Revisar identificador escrito'),back,skip];
    return [...wizardChoices(d).map((m,i):WizardAction=>({id:'model',label:m.label,modelIndex:i})),action('catalog','Actualizar catálogo'),action('manual','Ingresar ID manual'),diagnose,back,skip];
  }
  if(w.step==='review')return [action('next','Revisar y guardar configuración'),back,skip];
  const policy=d?.connectorPolicy?.find(p=>p.kind==='memory'&&Boolean(p.workspace)&&!p.offer);
  const release=approvedStorageRelease();
  const storageApproved=!!release&&release.platform===process.platform&&release.arch===process.arch;
  const list:WizardAction[]=[action('next','Abrir sesión sin más cambios')];
  if(!ytkInstallBlockReason()&&d?.ytkComponent?.managed==='absent')list.push(action('install','Instalar YTK administrado'));
  if(storageApproved&&policy?.enabled){
    list.push(action('register','Crear o reutilizar base y registrar YTK'));
    if(d?.ytkComponent?.registration==='configured')list.push(action('probe','Comprobar conexión MCP'));
  }
  if(policy?.enabled)list.push(action('memory-off','Suspender memoria en este proyecto'));
  else if(policy&&policy.source!=='global-deny')list.push(action('memory-on','Reactivar memoria del proyecto'));
  return [...list,diagnose,action('settings','Abrir configuración avanzada'),back];
}
export function wizardSelected(w:WizardState,d?:DoctorReport){
  const items=wizardMenu(w,d);
  return {items,index:Math.max(0,Math.min(items.length-1,w.menuIndex??0))};
}
