import assert from 'node:assert/strict';
import { test } from 'node:test';
import { currentMemoryDates, lexicalOverlap, normalizeContent, rankRecall } from '../src/memory/recall-quality.ts';
import type { MemoryEntry } from '../src/memory/provider.ts';

const candidate=(id:string,content:string,index:number,subjectKey?:string)=>{
  const entry:MemoryEntry={id,title:'Technical note',type:'decision',content,subjectKey};
  return {entry,row:id,index};
};
test('lexical overlap handles case and accents, never counts repeated terms twice',()=>{
  assert.equal(lexicalOverlap('Conexión conexión HTTP',{title:'CONEXION',content:'http'}),2);
  assert.equal(lexicalOverlap('CQRS',{title:'Cache',content:'redis'}),0);
});
test('rank prefers overlapping candidates, preserves provider order on ties and keeps zero overlap as weak signal',()=>{
  const rows=[candidate('a','cache',0),candidate('b','http retry',1),candidate('c','retry http',2),candidate('d','retry',3)];
  assert.deepEqual(rankRecall('http retry',rows).ranked.map(r=>[r.row,r.overlap]),[['b',2],['c',2],['d',1],['a',0]]);
});
test('normalized duplicates and divergent subject content are excluded conservatively',()=>{
  const rows=[candidate('a','same  value',0),candidate('b','same value',1),candidate('c','use v1',2,'client'),candidate('d','use v2',3,'client'),candidate('e','other',4)];
  const r=rankRecall('value',rows);
  assert.equal(normalizeContent(' same\tvalue '),'same value');
  assert.deepEqual(r.ranked.map(x=>x.row),['a','e']);
  assert.equal(r.conflicts,2);assert.equal(r.duplicates,1);
});
test('freshness rejects invalid and elapsed dates and preserves undated uncertainty',()=>{
  const now=Date.parse('2026-01-01T00:00:00Z');
  assert.equal(currentMemoryDates({},now),true);
  assert.equal(currentMemoryDates({reviewAt:'2026-01-01T00:00:00Z'},now),false);
  assert.equal(currentMemoryDates({expiresAt:'invalid'},now),false);
  assert.equal(currentMemoryDates({reviewAt:'2027-01-01T00:00:00Z'},now),true);
});
