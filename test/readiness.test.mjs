import assert from 'node:assert/strict';
import {test} from 'node:test';
import {template,evaluate,requirements} from '../scripts/readiness-evidence.mjs';
const commit='a'.repeat(40),version='0.1.0-rc.1';
const all=()=>({...template(commit,version),checks:requirements.map(r=>({...r,status:'pass',date:'2026-12-05',reference:'EV-123'})),decision:'approve'});
test('default evidence blocks distribution, even if CI alone passes',()=>{
  const e=template(commit,version);assert.equal(evaluate(e,commit,version).status,'hold');
  e.checks.find(r=>r.id==='ci').status='pass';Object.assign(e.checks.find(r=>r.id==='ci'),{date:'2026-12-05',reference:'EV-1'});
  assert.equal(evaluate(e,commit,version).passed,1);
  assert.equal(evaluate(e,commit,version).status,'hold');
});
test('each individual requirement and explicit human decision is necessary',()=>{
  for(const r of requirements){
    const e=all(),row=e.checks.find(x=>x.id===r.id);row.status='blocked';
    const result=evaluate(e,commit,version);assert.equal(result.status,'hold');assert.deepEqual(result.blockers,[{id:r.id,status:'blocked'}]);
  }
  const e=all();e.decision='hold';assert.equal(evaluate(e,commit,version).status,'hold');
  assert.equal(evaluate(all(),commit,version).status,'eligible-for-authorized-release-review');
});
test('wrong commit/version, missing, duplicate and mislabeled evidence are rejected',()=>{
  assert.throws(()=>evaluate(all(),'b'.repeat(40),version));
  assert.throws(()=>evaluate(all(),commit,'0.1.0-rc.2'));
  for(const mutate of [e=>e.checks.pop(),e=>e.checks[1]=e.checks[0],e=>e.checks[0].kind='pilot',e=>e.checks[0].reference='private/path',e=>e.checks[0].date='2026-02-31',e=>e.checks[0].rawPrompt='private']){
    const e=all();mutate(e);assert.throws(()=>evaluate(e,commit,version));
  }
});
