import {Input,ProcessTerminal,TuiAltScreen,matchesKey,isKeyRelease,isKeyRepeat,decodeKittyPrintable,type Component} from '@earendil-works/pi-tui';
import {stdin,stdout,stderr} from 'node:process';
import {basename} from 'node:path';
import {runApplication} from '../application.ts';
import {TuiSession,parseLaunch,MAX_PROMPT,safeText} from './session.ts';
import {renderShell,terminalTitle,usableViewport,MIN_COLS,MIN_ROWS} from './layout.ts';

function safeInput(text:string){return text.length<=MAX_PROMPT&&!text.includes('\n')&&safeText(text)===text;}
/** No raw terminal data gets into a text component. Paste is accepted only
 * as an entire bounded composer paste; never as a gate response or command. */
function edit(input:Input,data:string){
  const previous=input.getValue();
  const printable=decodeKittyPrintable(data);
  if(printable!==undefined){if(!safeInput(printable))return;}
  else if(!safeInput(data)&&!(['backspace','delete','left','right','home','end'] as const).some(key=>matchesKey(data,key)))return;
  if(data.length>MAX_PROMPT)return;
  input.handleInput(data);
  if(!safeInput(input.getValue()))input.setValue(previous);
}
export async function runTui(args:readonly string[]):Promise<number>{
  let launch;
  try{launch=parseLaunch(args);}catch(error){stderr.write((error as Error).message+'\n');return 1;}
  const title=terminalTitle(process.env.YOUR_GEAR_TUI_TITLE),workspace=basename(process.cwd())||'workspace';
  if(launch.preview){
    const session=new TuiSession(launch,async()=>{throw Error('preview only');});
    stdout.write(renderShell(session,100,24,{title,workspace:'preview',inputLine:'> Escribí una tarea...',color:false}).lines.join('\n')+'\n');
    return 0;
  }
  if(!stdin.isTTY||!stdout.isTTY||!stderr.isTTY||process.env.TERM==='dumb'){
    stderr.write('Your Gear TUI requiere terminal interactiva compatible. Usá la CLI o your-gear tui --preview.\n');return 1;
  }
  if(process.env.PI_TUI_WRITE_LOG){stderr.write('Desactivá PI_TUI_WRITE_LOG para evitar guardar contenido de la sesión TUI.\n');return 1;}
  const terminal=new ProcessTerminal();
  if(!usableViewport(terminal.columns,terminal.rows)){
    stderr.write('Your Gear TUI requiere al menos '+MIN_COLS+' columnas y '+MIN_ROWS+' filas. Ampliá la terminal o usá la CLI.\n');return 1;
  }
  const tui=new TuiAltScreen(terminal,false,undefined,{mouse:false});
  const composer=new Input({prompt:'> ',placeholder:'Escribí una tarea...'});
  const answer=new Input({prompt:'Respuesta > ',placeholder:'(sin aprobación)'});
  composer.focused=true;answer.focused=true;
  let offset:number|undefined,gateOffset=0,gateId:number|undefined,lastView='session',closing=false,discardPaste=false;
  let previousLayout={offset:0,maxOffset:0},renderedGateId:number|undefined;
  let finish:()=>void=()=>{};
  const ended=new Promise<void>(resolve=>{finish=resolve;});
  const session=new TuiSession(launch,runApplication,()=>{
    const id=session.gate?.id;
    if(gateId!==id){gateId=id;gateOffset=0;answer.setValue('');}
    if(lastView!==session.view){lastView=session.view;offset=undefined;}
    tui.requestRender();
  });
  const color=process.env.NO_COLOR===undefined&&process.env.YOUR_GEAR_TUI_COLOR!=='0';
  const root:Component={
    render(width:number){
      const field=session.gate?answer:composer;
      const fieldWidth=Math.max(1,Math.min(240,width));
      const inputLine=field.render(fieldWidth)[0]??'';
      const rendered=renderShell(session,width,terminal.rows,{title,workspace,inputLine,offset,gateOffset,color});
      previousLayout={offset:rendered.offset,maxOffset:rendered.maxOffset};
      renderedGateId=usableViewport(width,terminal.rows)?session.gate?.id:undefined;
      return rendered.lines;
    },
    invalidate(){},
  };
  tui.setLayoutRoot(root);
  const close=()=>{
    if(closing)return;closing=true;
    // Ownership stays here until the application settles and releases its
    // workspace/connector resources. Never force a second invocation.
    void session.close().then(finish,finish);
  };
  const interrupt=()=>{if(session.active)session.cancel();else close();};
  const offInput=tui.addInputListener(data=>{
    if(closing||isKeyRelease(data))return {consume:true};
    if(matchesKey(data,'ctrl+c')){if(!isKeyRepeat(data))interrupt();return {consume:true};}
    if(discardPaste){
      if(data.includes('\x1b[201~'))discardPaste=false;
      return {consume:true};
    }
    if(data.includes('\x1b[200~')||data.includes('\x1b[201~')){
      const match=/^\x1b\[200~([\s\S]*)\x1b\[201~$/.exec(data);
      if(!match&&data.includes('\x1b[200~')&&!data.includes('\x1b[201~'))discardPaste=true;
      if(match&&!session.active&&!session.gate&&session.view==='session'&&usableViewport(terminal.columns,terminal.rows)){
        const text=match[1].replace(/\r\n|\r|\n/g,' ');
        if(safeInput(text)&&composer.getValue().length+text.length<=MAX_PROMPT){
          composer.handleInput('\x1b[200~'+text+'\x1b[201~');
          if(!safeInput(composer.getValue()))composer.setValue('');
        }
      }
      tui.requestRender();return {consume:true};
    }
    if(!usableViewport(terminal.columns,terminal.rows))return {consume:true};
    const gate=session.gate;
    if(matchesKey(data,'pageUp')||matchesKey(data,'pageDown')){
      const delta=matchesKey(data,'pageUp')?-Math.max(1,terminal.rows-9):Math.max(1,terminal.rows-9);
      const next=Math.max(0,Math.min(previousLayout.maxOffset,previousLayout.offset+delta));
      if(gate)gateOffset=next;else offset=next===previousLayout.maxOffset?undefined:next;
    }else if(gate){
      if(matchesKey(data,'escape')&&!isKeyRepeat(data)){if(gate.kind==='setup')session.cancel();else session.answer(gate.id,'');}
      else if(matchesKey(data,'enter')&&!isKeyRepeat(data)&&renderedGateId===gate.id){
        // Empty or arbitrary text is passed to the existing domain parser.
        // Only an explicit typed 's' is affirmative for boolean gates.
        const value=answer.getValue();answer.setValue('');
        session.answer(gate.id,value);
      }else if(!matchesKey(data,'enter'))edit(answer,data);
    }else if(matchesKey(data,'tab'))session.selectNext();
    else if(!session.active){
      if(matchesKey(data,'f10')&&!isKeyRepeat(data))close();
      else if(matchesKey(data,'f5')&&!isKeyRepeat(data)){offset=undefined;void session.refresh();}
      else if(session.view==='session'){
        if(matchesKey(data,'enter')&&!isKeyRepeat(data)){
          const value=composer.getValue();
          if(value.trim()&&safeInput(value)){composer.setValue('');offset=undefined;void session.submit(value);}
        }else if(!matchesKey(data,'enter'))edit(composer,data);
      }
    }
    tui.requestRender();return {consume:true};
  });
  stdin.on('end',close);stdin.on('close',close);stdin.on('error',close);stdout.on('error',close);
  process.on('SIGINT',interrupt);process.on('SIGTERM',close);
  // Don't suspend a session with outstanding effects/gates through the TUI.
  tui.setSuspendSignalHandler(interrupt);
  try{
    tui.start();await ended;
    return session.result?.exitCode??0;
  }catch{
    await session.close();
    return 1;
  }finally{
    offInput();stdin.off('end',close);stdin.off('close',close);stdin.off('error',close);stdout.off('error',close);
    process.off('SIGINT',interrupt);process.off('SIGTERM',close);
    try{tui.stop({preserveScreen:true});}catch{/* SDK exit restoration is best effort */}
  }
}
