// UI experiment only; launch in a disposable offline VM/profile. Not a security boundary.
import {createFixture} from '../shared/fixture.mjs';
export default function gearSpike(pi) {
  const fixture=createFixture();
  const status=(ctx,phase,tokens=0)=>{
    ctx.ui.setStatus('gear','Gear fixture | '+phase+' | '+tokens+' tokens simulados');
    ctx.ui.setWidget('gear',['YOUR GEAR · 11.B · sin LLM / sin efectos','Modelo fixture/no-llm · Auto · '+phase]);
  };
  pi.on('session_start',(_event,ctx)=>status(ctx,'Listo'));
  pi.on('session_shutdown',()=>fixture.cancel());
  pi.on('tool_call',()=>({block:true,reason:'Spike: ninguna herramienta autorizada'}));
  pi.on('user_bash',()=>({result:{output:'Spike: shell bloqueado',exitCode:1,cancelled:false,truncated:false}}));
  pi.registerCommand('gear-cancel',{description:'Cancelar fixture',handler:async(_args,ctx)=>{fixture.cancel();ctx.ui.notify('Cancelación solicitada','info');}});
  pi.registerCommand('gear-status',{description:'Estado del fixture',handler:async(_args,ctx)=>ctx.ui.notify(fixture.busy?'Activo':'Listo','info')});
  pi.on('input',async(event,ctx)=>{
    if(!ctx.hasUI || event.images?.length || fixture.busy)return {action:'handled'};
    // Run outside native agent loop; never call prompt/sendUserMessage.
    const emit=e=>{
      if(e.kind==='status')status(ctx,e.phase,e.tokens);
      else if(e.kind==='result')status(ctx,e.status);
      else if(e.kind==='plan'||e.kind==='chunk'||e.kind==='prompt'){
        pi.sendMessage({customType:'gear-fixture',content:e.text,display:true},{triggerTurn:false});
      }
    };
    await fixture.submit(event.text,emit,async(description,signal)=>{
      const choice=await ctx.ui.select(description,['Rechazar','Aprobar'],{signal});
      return !signal.aborted && choice==='Aprobar';
    });
    return {action:'handled'};
  });
}
