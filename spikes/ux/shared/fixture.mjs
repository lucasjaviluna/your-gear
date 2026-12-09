// Synthetic presentation workload only. No filesystem, shell, credentials or model.
export function createFixture({pause = ms => new Promise(resolve => setTimeout(resolve, ms))} = {}) {
  let current = null, nextId = 0;
  async function submit(text, emit, approve) {
    if (current) return 'busy';
    if (typeof text !== 'string' || !text.trim()) return 'empty';
    const id = ++nextId, controller = new AbortController();
    current = controller;
    const signal = controller.signal;
    const send = event => { if (current === controller) emit({id, ...event}); };
    const stop = () => { if (signal.aborted) throw new Error('cancelled'); };
    try {
      send({kind:'prompt',text});
      send({kind:'status',phase:'Classifier',model:'fixture/no-llm',tokens:0});
      await pause(180); stop();
      send({kind:'status',phase:'Planner',model:'fixture/no-llm',tokens:120});
      send({kind:'plan',text:'1. Analizar (simulado)\n2. Ejecutar (simulado)\n3. Verificar (simulado)'});
      const allowed = await new Promise((resolve,reject) => {
        const abort = () => resolve(false);
        signal.addEventListener('abort',abort,{once:true});
        Promise.resolve().then(() => approve('Aprobar plan simulado',signal)).then(resolve,reject)
          .finally(() => signal.removeEventListener('abort',abort));
      });
      stop();
      if (allowed !== true) { send({kind:'result',status:'rejected'}); return 'rejected'; }
      send({kind:'status',phase:'Executor',model:'fixture/no-llm',tokens:240});
      for(let i=1;i<=24;i++){await pause(55);stop();send({kind:'chunk',text:'Paso simulado '+i+' de 24. Sin efectos externos.'});}
      send({kind:'status',phase:'Verifier',model:'fixture/no-llm',tokens:640});
      await pause(120);stop();
      send({kind:'result',status:'completed'}); return 'completed';
    } catch(error) {
      const status=signal.aborted?'cancelled':'failed';
      send({kind:'result',status}); return status;
    } finally { current=null; }
  }
  return {submit,cancel:()=>current?.abort(),get busy(){return current!==null;}};
}
