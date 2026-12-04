import type { MemoryEntry } from './provider.ts';

export const RECALL_QUALITY_VERSION=1;
export type RecallQuality = Readonly<{
  candidates:number; eligible:number; rejected:number; duplicates:number; conflicts:number;
  selected:number; budgetOmitted:number; zeroOverlap:number; dated:number;
  mode?:'bootstrap'; irrelevantOmitted?:number;
}>;

export function normalizeContent(value:string):string{
  return value.normalize('NFKC').trim().replace(/\s+/gu,' ');
}
function terms(value:string):Set<string>{
  return new Set((value.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]).filter(t=>t.length>=2));
}
/** A lexical signal, not semantic confidence. Preserve provider rank on ties. */
export function lexicalOverlap(query:string,entry:Pick<MemoryEntry,'title'|'content'>):number{
  const requested=terms(query),found=terms(entry.title+' '+entry.content);
  return [...requested].filter(t=>found.has(t)).length;
}
export function currentMemoryDates(entry:Pick<MemoryEntry,'reviewAt'|'expiresAt'>,now=Date.now()):boolean{
  return [entry.reviewAt,entry.expiresAt].every(date=>date===undefined||
    (typeof date==='string'&&date.length<=64&&Number.isFinite(Date.parse(date))&&Date.parse(date)>now));
}
type Candidate<T>={entry:MemoryEntry;row:T;index:number};
export function rankRecall<T>(query:string,candidates:readonly Candidate<T>[]){
  const subjects=new Map<string,Set<string>>();
  for(const {entry} of candidates){
    if(!entry.subjectKey)continue;
    const values=subjects.get(entry.subjectKey)??new Set<string>();
    values.add(normalizeContent(entry.content));subjects.set(entry.subjectKey,values);
  }
  let conflicts=0,duplicates=0;
  const seen=new Set<string>();
  const ranked=candidates.map(candidate=>({...candidate,overlap:lexicalOverlap(query,candidate.entry)}))
    .sort((a,b)=>b.overlap-a.overlap||a.index-b.index)
    .filter(({entry})=>{
      if(entry.subjectKey&&(subjects.get(entry.subjectKey)?.size??0)>1){conflicts++;return false;}
      const key=normalizeContent(entry.content);
      if(seen.has(key)){duplicates++;return false;}
      seen.add(key);return true;
    });
  return {ranked,conflicts,duplicates};
}
