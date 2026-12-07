// Local release decision aid, not a signature, attestation or publishing tool.
export const requirements=Object.freeze([
  ['ci','automated'],['package-rollback','automated'],['security-inventory','automated'],['resource-stress','automated'],['component-native-fixture','automated'],['configuration-regression','automated'],
  ['direct-subscription','pilot'],['a7-human-task','pilot'],['classifier-expanded','pilot'],['sdd-requirements','pilot'],
  ['auto-routing','pilot'],['mcp-lifecycle','pilot'],['ytk-recovery','pilot'],['component-manager-pilot','pilot'],['configuration-onboarding-pilot','pilot'],['memory-quality','pilot'],
  ['rag-lab','pilot'],['recovery-locks','pilot'],['retry-budget','pilot'],['telemetry-collector','pilot'],
  ['windows-terminal','pilot'],['linux-terminal','pilot'],['macos-terminal','pilot'],['vscode-terminal','pilot'],
  ['installed-upgrade-rollback','pilot'],['advisories-reviewed','review'],['isolation-reviewed','review'],
  ['performance-reviewed','review'],['privacy-reviewed','review'],['license-distribution','review'],['support-owner','review'],
  ['ytk-release-trust','review'],['release-authority','review'],
].map(([id,kind])=>Object.freeze({id,kind})));
const commitPattern=/^[a-f0-9]{40}$/;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const validDay=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const invalid=()=>new Error('Invalid readiness evidence schema or candidate identity.');
export function template(commit,version){
  if(typeof commit!=='string'||!commitPattern.test(commit)||typeof version!=='string'||!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version))throw invalid();
  return {schema:1,commit,version,checks:requirements.map(({id,kind})=>({id,kind,status:'pending',date:null,reference:null})),decision:'hold'};
}
// A reference is an opaque evidence ticket number, not a URL, path, name or log.
// The reviewer keeps actual evidence in a separately protected location.
export function evaluate(evidence,commit,version){
  const expected=template(commit,version);
  if(!exact(evidence,['schema','commit','version','checks','decision'])||evidence.schema!==1||
    evidence.commit!==expected.commit||evidence.version!==expected.version||
    !Array.isArray(evidence.checks)||evidence.checks.length!==requirements.length||
    !['hold','approve'].includes(evidence.decision))throw invalid();
  const rows=new Map();
  for(const row of evidence.checks){
    if(!exact(row,['id','kind','status','date','reference'])||rows.has(row.id)||
      !['pending','pass','fail','blocked'].includes(row.status)||
      !requirements.some(r=>r.id===row.id&&r.kind===row.kind))throw invalid();
    if(row.status==='pending'){
      if(row.date!==null||row.reference!==null)throw invalid();
    }else if(!validDay(row.date)||typeof row.reference!=='string'||!/^EV-[0-9]{1,10}$/.test(row.reference))throw invalid();
    rows.set(row.id,row);
  }
  const blockers=requirements.filter(r=>rows.get(r.id)?.status!=='pass').map(r=>({id:r.id,status:rows.get(r.id)?.status??'pending'}));
  if(evidence.decision!=='approve')blockers.push({id:'human-decision',status:'hold'});
  return {schema:1,commit,version,status:blockers.length?'hold':'eligible-for-authorized-release-review',passed:requirements.length-requirements.filter(r=>rows.get(r.id)?.status!=='pass').length,total:requirements.length,blockers,
    disclaimer:'Self-reported checklist only; independently verify references, artifact hashes, authority and actual evidence. Never publishes or grants permissions.'};
}
