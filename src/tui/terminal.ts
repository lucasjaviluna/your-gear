import {Editor,Input,ProcessTerminal,TuiAltScreen,matchesKey,isKeyRelease,isKeyRepeat,decodeKittyPrintable,type Component} from '@earendil-works/pi-tui';
import {stdin,stdout,stderr} from 'node:process';
import {basename,join} from 'node:path';
import {homedir} from 'node:os';
import {resolveRuntime} from '../configuration/service.ts';
import {onboardingState} from '../developer/onboarding.ts';
import {MAX_SECRET,validSecret} from '../configuration/credential-store.ts';
import {resolveRuntimePreferences} from '../configuration/runtime-settings.ts';
import {runApplication} from '../application.ts';
import {TuiSession,parseLaunch,preferredLaunch,MAX_PROMPT,safeText,choices} from './session.ts';
import {renderShell,terminalTitle,usableViewport,MIN_COLS,MIN_ROWS} from './layout.ts';

export function conversationLaunch(args:readonly string[]){
  const enabled=args[0]==='--conversation';
  return {enabled,args:enabled?args.slice(1):args};
}
function safePrompt(text:string){return text.length<=MAX_PROMPT&&safeText(text)===text;}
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
  const experience=conversationLaunch(args);
  args=experience.args;
  let launch;
  try{launch=parseLaunch(args);}catch(error){stderr.write((error as Error).message+'\n');return 1;}
  // A broken preference file must not prevent access to Config / Doctor.
  let runtimeEnv=resolveRuntimePreferences({},process.env).env;
  if(!launch.preview)try{runtimeEnv=resolveRuntime(join(homedir(),'.your-gear'),process.env).env;}
  catch{stderr.write('Preferencias runtime inválidas; revisá Config / Doctor.\n');}
  launch=preferredLaunch(launch,args,runtimeEnv.YOUR_GEAR_TUI_DEFAULT_ROUTE);
  const title=terminalTitle(runtimeEnv.YOUR_GEAR_TUI_TITLE),workspace=basename(process.cwd())||'workspace';
  if(launch.preview){
    const session=new TuiSession(launch,async()=>{throw Error('preview only');});
    stdout.write(renderShell(session,100,24,{title,workspace:'preview',inputLine:'> Escribí una tarea...',color:false,conversation:experience.enabled}).lines.join('\n')+'\n');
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
  const paletteInput=new Input({prompt:'Buscar > ',placeholder:'comando o sección'});paletteInput.focused=true;
  const identity=(value:string)=>value;
  const editor=experience.enabled?new Editor(tui,{borderColor:identity,selectList:{selectedPrefix:identity,selectedText:identity,description:identity,scrollInfo:identity,noMatch:identity}}):undefined;
  if(editor){editor.focused=true;editor.disableSubmit=true;}
  // The regular shell still owns all forms and approvals. The multiline
  // editor can only compose literal requests in the session view.
  composer.focused=true;answer.focused=true;
  let offset:number|undefined,gateOffset=0,gateId:number|undefined,lastView='session',closing=false,discardPaste=false;
  let previousLayout={offset:0,maxOffset:0},renderedGateId:number|undefined,renderedArmed=false,renderedChoice=-1,renderedWidth=0,renderedRows=0;
  let lastForm='',secretInput='';
  let finish:()=>void=()=>{};
  const ended=new Promise<void>(resolve=>{finish=resolve;});
  const session=new TuiSession(launch,runApplication,()=>{
    const id=session.gate?.id;
    if(gateId!==id){gateId=id;gateOffset=0;answer.setValue('');secretInput='';}
    if(lastView!==session.view){lastView=session.view;offset=undefined;}
    const settingsEditor=session.settingsCenter?.editor;
    const form=session.wizard?'wizard:'+session.wizard.step+':'+session.wizard.manual+':'+!!session.wizard.providerEditing:session.draft?.step??(settingsEditor?'setting:'+settingsEditor.field.id+':'+(settingsEditor.choices.length?'choice':'input'):session.preferencesEditing?'preferences':session.exportEditing?'endpoint':'');
    if(form!==lastForm){lastForm=form;composer.setValue(settingsEditor&&!settingsEditor.choices.length&&safeInput(settingsEditor.initial)?settingsEditor.initial:'');offset=session.settingsCenter||session.wizard?0:undefined;}
    tui.requestRender();
  },runtimeEnv.YOUR_GEAR_TUI_METRICS_WINDOW,experience.enabled);
  const color=runtimeEnv.NO_COLOR===undefined&&runtimeEnv.YOUR_GEAR_TUI_COLOR!=='0';
  const root:Component={
    render(width:number){
      const field=session.gate?answer:composer;
      const fieldWidth=Math.max(1,Math.min(240,width));
      const inputLine=session.gate?.kind==='secret'?'Clave oculta > '+(secretInput?'[entrada presente]':'(vacío)'):field.render(fieldWidth)[0]??'';
      const editorLines=editor&&!session.gate&&session.view==='session'&&!session.active?editor.render(fieldWidth):undefined;
      const rendered=renderShell(session,width,terminal.rows,{title,workspace,inputLine,offset,gateOffset,color,conversation:experience.enabled,editorLines,paletteInput:session.palette?paletteInput.render(fieldWidth)[0]:undefined});
      previousLayout={offset:rendered.offset,maxOffset:rendered.maxOffset};
      renderedGateId=usableViewport(width,terminal.rows)?session.gate?.id:undefined;
      renderedArmed=session.gateArmed;renderedChoice=session.gateChoice;renderedWidth=terminal.columns;renderedRows=terminal.rows;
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
      if(match&&session.gate?.kind==='secret'&&usableViewport(terminal.columns,terminal.rows)&&validSecret(match[1])&&secretInput.length+match[1].length<=MAX_SECRET){secretInput+=match[1];}
      else if(match&&!session.active&&!session.gate&&!session.palette&&session.view==='session'&&usableViewport(terminal.columns,terminal.rows)){
        if(editor){
          const text=match[1].replace(/\r\n|\r/g,'\n');
          const next=editor.getText()+text;
          // Append the entire validated paste, never interpret pasted keys.
          if(safePrompt(next))editor.setText(next);
          else session.setNotice('Pegado rechazado: longitud o caracteres de control.');
        }else{
          const text=match[1].replace(/\r\n|\r|\n/g,' ');
          if(safeInput(text)&&composer.getValue().length+text.length<=MAX_PROMPT){
            composer.handleInput('\x1b[200~'+text+'\x1b[201~');
            if(!safeInput(composer.getValue()))composer.setValue('');
          }
        }
      }
      tui.requestRender();return {consume:true};
    }
    if(!usableViewport(terminal.columns,terminal.rows))return {consume:true};
    const gate=session.gate;
    if(!gate&&session.palette){
      if(matchesKey(data,'escape')&&!isKeyRepeat(data)){session.closePalette();paletteInput.setValue('');}
      else if(matchesKey(data,'up')||matchesKey(data,'down'))session.movePalette(matchesKey(data,'up')?-1:1);
      else if(matchesKey(data,'enter')&&!isKeyRepeat(data)){offset=0;void session.choosePalette();if(!session.palette)paletteInput.setValue('');}
      else if(!matchesKey(data,'enter')){const previous=paletteInput.getValue();edit(paletteInput,data);if(paletteInput.getValue().length>80)paletteInput.setValue(previous);session.filterPalette(paletteInput.getValue());}
      tui.requestRender();return {consume:true};
    }
    if(!gate&&matchesKey(data,'ctrl+k')&&!isKeyRepeat(data)){
      if(session.openPalette())paletteInput.setValue('');
      tui.requestRender();return {consume:true};
    }
    if(matchesKey(data,'pageUp')||matchesKey(data,'pageDown')){
      const step=Math.max(1,terminal.rows-(editor&&!gate&&session.view==='session'?Math.max(9,Math.ceil(terminal.rows*.3)+7):9));
      const delta=matchesKey(data,'pageUp')?-step:step;
      const next=Math.max(0,Math.min(previousLayout.maxOffset,previousLayout.offset+delta));
      if(gate)gateOffset=next;else offset=next===previousLayout.maxOffset?undefined:next;
    }else if(gate?.kind==='secret'){
      if(matchesKey(data,'escape')&&!isKeyRepeat(data)){secretInput='';session.cancel();}
      else if(matchesKey(data,'backspace'))secretInput=secretInput.slice(0,-1);
      else if(matchesKey(data,'enter')&&!isKeyRepeat(data)&&renderedGateId===gate.id&&renderedWidth===terminal.columns&&renderedRows===terminal.rows){
        if(validSecret(secretInput)&&previousLayout.offset===previousLayout.maxOffset){const value=secretInput;secretInput='';session.answer(gate.id,value);}
      }else{
        const printable=decodeKittyPrintable(data)??data;
        if(validSecret(printable)&&secretInput.length+printable.length<=MAX_SECRET)secretInput+=printable;
      }
    }else if(gate){
      const opts=choices(gate);
      if(matchesKey(data,'escape')&&!isKeyRepeat(data)){if(gate.kind==='setup')session.cancel();else session.answer(gate.id,'');}
      else if(opts&&(matchesKey(data,'left')||matchesKey(data,'right')||matchesKey(data,'up')||matchesKey(data,'down'))&&!isKeyRepeat(data))session.changeChoice(matchesKey(data,'left')||matchesKey(data,'up')?-1:1);
      else if(matchesKey(data,'enter')&&!isKeyRepeat(data)&&renderedGateId===gate.id&&renderedWidth===terminal.columns&&renderedRows===terminal.rows){
        if(opts){
          if(renderedChoice===session.gateChoice)session.confirmChoice(gate.id,previousLayout.offset===previousLayout.maxOffset,renderedArmed);
        }else{
          const value=answer.getValue();answer.setValue('');
          if(value.trim()&&previousLayout.offset!==previousLayout.maxOffset){session.setNotice('Revisá el preview hasta el final antes de responder.');}
          else session.answer(gate.id,value);
        }
      }else if(!opts&&!matchesKey(data,'enter'))edit(answer,data);
    }else if(matchesKey(data,'tab')||matchesKey(data,'shift+tab'))session.selectNext(matchesKey(data,'shift+tab')?-1:1);
    else if(session.view==='session'&&matchesKey(data,'f6')&&!isKeyRepeat(data)){offset=undefined;session.toggleDiagnostics();}
    else if(!session.active){
      if(matchesKey(data,'f10')&&!isKeyRepeat(data))close();
      else if(matchesKey(data,'escape')&&!isKeyRepeat(data)){composer.setValue('');if(session.view==='session')editor?.setText('');if(session.wizard){offset=0;session.wizardBack();}else session.cancelDraft();}
      else if(session.wizard){
        const w=session.wizard;
        const editing=w.manual||w.providerEditing;
        if(matchesKey(data,'enter')&&!isKeyRepeat(data)){
          const value=composer.getValue();
          if(safeInput(value)){offset=0;void session.chooseWizardAction(value);}
        }else if(!editing&&(matchesKey(data,'up')||matchesKey(data,'down')||matchesKey(data,'left')||matchesKey(data,'right'))&&!isKeyRepeat(data)){
          offset=0;session.moveWizardMenu(matchesKey(data,'left')||matchesKey(data,'up')?-1:1);
        }else if(editing&&!matchesKey(data,'enter'))edit(composer,data);
        else if(matchesKey(data,'f5')&&!isKeyRepeat(data)){offset=0;void session.wizardDiagnostic();}
      }
      else if(session.draft||session.preferencesEditing||session.exportEditing){
        if(session.draft?.step==='ready'){
          if((matchesKey(data,'f8')||matchesKey(data,'enter'))&&!isKeyRepeat(data))void session.recoverSelected();
        }else if(matchesKey(data,'enter')&&!isKeyRepeat(data)){
          const value=composer.getValue();
          if(safeInput(value)){
            composer.setValue('');
            if(session.draft)void session.advanceRecovery(value);
            else if(session.preferencesEditing)void session.savePreferences(value);
            else void session.sendMetrics(value);
          }
        }else if(!matchesKey(data,'enter'))edit(composer,data);
      }else if(session.view==='settings'&&session.settingsCenter){
        const e=session.settingsCenter.editor;
        if(e){
          if(matchesKey(data,'f8')&&!isKeyRepeat(data)){offset=0;void session.saveSettingsValue('',true);}
          else if(matchesKey(data,'f9')&&!isKeyRepeat(data)){offset=0;session.customSettingsModel();}
          else if(e.choices.length&&(matchesKey(data,'left')||matchesKey(data,'right')||matchesKey(data,'up')||matchesKey(data,'down'))){offset=0;session.moveSettingsChoice(matchesKey(data,'left')||matchesKey(data,'up')?-1:1);}
          else if(matchesKey(data,'enter')&&!isKeyRepeat(data)){const value=composer.getValue();if(safeInput(value)){offset=0;void session.saveSettingsValue(value);}}
          else if(!e.choices.length&&!matchesKey(data,'enter'))edit(composer,data);
        }else if(matchesKey(data,'left')||matchesKey(data,'right')){offset=0;session.moveSettingsSection(matchesKey(data,'left')?-1:1);}
        else if(matchesKey(data,'up')||matchesKey(data,'down')){offset=0;session.moveSettingsField(matchesKey(data,'up')?-1:1);}
        else if(matchesKey(data,'enter')&&!isKeyRepeat(data)){offset=0;session.startSettingsEdit();}
        else if(matchesKey(data,'f5')&&!isKeyRepeat(data)){offset=0;void session.refresh();}
        else if(matchesKey(data,'f6')&&!isKeyRepeat(data)){offset=0;void session.catalog();}
      }else if(matchesKey(data,'f5')&&!isKeyRepeat(data)){offset=0;void session.refresh();}
      else if(session.view==='history'){
        if(matchesKey(data,'up')||matchesKey(data,'down')){offset=0;session.moveHistory(matchesKey(data,'up')?-1:1);}
        else if((matchesKey(data,'f6')||matchesKey(data,'enter'))&&!isKeyRepeat(data)){offset=0;void session.inspectSelected();}
        else if((matchesKey(data,'f7')||data==='r')&&!isKeyRepeat(data)){offset=undefined;session.startRecovery();}
      }else if(session.view==='metrics'){
        if(session.liveMetrics){/* Only local scrolling and palette navigation here. */}
        else if(matchesKey(data,'up')||matchesKey(data,'down')){offset=0;session.moveMetricsTrace(matchesKey(data,'up')?-1:1);}
        else if(matchesKey(data,'enter')&&!isKeyRepeat(data)){offset=0;void session.inspectMetricsTrace();}
        else if(matchesKey(data,'f6')&&!isKeyRepeat(data)){offset=0;void session.cycleWindow();}
        else if(matchesKey(data,'f7')&&!isKeyRepeat(data)){offset=0;void session.exportMetrics('json');}
        else if(matchesKey(data,'f8')&&!isKeyRepeat(data)){offset=0;void session.exportMetrics('otlp');}
        else if(matchesKey(data,'f9')&&!isKeyRepeat(data))session.editEndpoint();
      }else if(session.view==='settings'){
        if(matchesKey(data,'f6')&&!isKeyRepeat(data)){offset=0;void session.catalog();}
        else if(matchesKey(data,'f7')&&!isKeyRepeat(data)){offset=0;void session.openSettingsCenter();}
        else if(matchesKey(data,'f9')&&!isKeyRepeat(data)){offset=0;void session.openWizard();}
      }else if(session.view==='session'){
        if(matchesKey(data,'enter')&&!isKeyRepeat(data)){
          const value=editor?editor.getText():composer.getValue();
          if(value.trim()&&(editor?safePrompt(value):safeInput(value))){
            composer.setValue('');editor?.setText('');offset=undefined;void session.submit(value);
          }
        }else if(editor){
          const before=editor.getText();
          if(matchesKey(data,'alt+enter')||matchesKey(data,'shift+enter')||matchesKey(data,'ctrl+enter')){
            if(before.length<MAX_PROMPT)editor.handleInput(data);
          }else if(!matchesKey(data,'enter')){
            const printable=decodeKittyPrintable(data);
            const allowed=['backspace','delete','left','right','up','down','home','end'] as const;
            if(data.length<=MAX_PROMPT&&(printable!==undefined?safeInput(printable):safeInput(data)||allowed.some(key=>matchesKey(data,key))))editor.handleInput(data);
          }
          if(!safePrompt(editor.getText()))editor.setText(before);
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
    tui.start();
    const firstRun=onboardingState(join(homedir(),'.your-gear'));
    if(firstRun==='new')void session.openWizard();
    else if(firstRun==='invalid')session.setNotice('Configuración de usuario inválida. Config F5/F9 para revisar; no se sobrescribe.');
    await ended;
    return session.result?.exitCode??0;
  }catch{
    await session.close();
    return 1;
  }finally{
    secretInput='';offInput();stdin.off('end',close);stdin.off('close',close);stdin.off('error',close);stdout.off('error',close);
    process.off('SIGINT',interrupt);process.off('SIGTERM',close);
    try{tui.stop({preserveScreen:true});}catch{/* SDK exit restoration is best effort */}
  }
}
