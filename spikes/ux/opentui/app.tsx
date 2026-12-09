import {createCliRenderer, type TextareaRenderable} from '@opentui/core';
import {createRoot,useKeyboard} from '@opentui/react';
import {useState,useRef,useEffect} from 'react';
import {createFixture} from '../shared/fixture.mjs';

const renderer=await createCliRenderer({exitOnCtrlC:false});
const root=createRoot(renderer);
function App(){
  const fixture=useRef(createFixture()).current;
  const editor=useRef<TextareaRenderable>(null);
  const [rows,setRows]=useState<string[]>(['YOUR GEAR · 11.C · fixture sin LLM ni efectos']);
  const [status,setStatus]=useState('Listo | fixture/no-llm | 0 tokens simulados');
  const [gate,setGate]=useState<string|null>(null);
  const [selection,setSelection]=useState(0);
  const choice=useRef(0);
  const pending=useRef<((v:boolean)=>void)|null>(null);
  const [focus,setFocus]=useState<'editor'|'scroll'>('editor');
  const finish=(value:boolean)=>{const resolve=pending.current;pending.current=null;setGate(null);resolve?.(value);};
  useEffect(()=>()=>{fixture.cancel();pending.current?.(false);pending.current=null;},[fixture]);
  const submit=()=>{
    if(fixture.busy||pending.current)return;
    const text=editor.current?.plainText??'';
    if(!text.trim())return;
    editor.current?.setText('');
    void fixture.submit(text,e=>{
      if(e.kind==='status')setStatus(e.phase+' | '+e.model+' | '+e.tokens+' tokens simulados');
      else if(e.kind==='result')setStatus(e.status);
      else if(e.kind==='prompt'||e.kind==='plan'||e.kind==='chunk')setRows(old=>[...old.slice(-300),e.text]);
    },(description,signal)=>new Promise<boolean>(resolve=>{
      if(signal.aborted){resolve(false);return;}
      pending.current=resolve;choice.current=0;setSelection(0);setGate(description);
    }));
  };
  useKeyboard(key=>{
    if(key.name==='c'&&key.ctrl){
      if(fixture.busy){fixture.cancel();finish(false);}else{root.unmount();renderer.destroy();}
      return;
    }
    if(pending.current){
      if(key.name==='up'||key.name==='down'){choice.current=1-choice.current;setSelection(choice.current);}
      else if(key.name==='return')finish(choice.current===1);
      else if(key.name==='escape')finish(false);
      return;
    }
    if(key.name==='tab')setFocus(f=>f==='editor'?'scroll':'editor');
    if(key.name==='escape'&&fixture.busy)fixture.cancel();
  });
  return <box flexDirection="column" width="100%" height="100%">
    <text fg="#55baff">YOUR GEAR · OpenTUI / React (experimental)</text>
    <scrollbox flexGrow={1} focused={focus==='scroll'&&!gate} stickyScroll stickyStart="bottom">
      {rows.map((row,i)=><text key={i}>{row}</text>)}
    </scrollbox>
    {gate?<box border flexDirection="column"><text>{gate}</text><text>{selection===0?'❯ ':'  '}Rechazar</text><text>{selection===1?'❯ ':'  '}Aprobar</text><text>↑↓ · Enter · Esc</text></box>:null}
    <textarea ref={editor} height={4} focused={focus==='editor'&&!gate} placeholder="Escribí una tarea ficticia" keyBindings={[{name:'return',ctrl:true,action:'submit'}]} onSubmit={submit}/>
    <text fg="#55baff">{status}</text>
    <text>Ctrl+Enter enviar | Tab foco | Esc cancelar | Ctrl+C cancelar/salir</text>
  </box>;
}
root.render(<App/>);
