import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RequestIdentity } from './request.ts';

const ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const MAX_BYTES = 256 * 1024;
const MAX_EVENTS = 1000;
export type Phase = 'created' | 'classifying' | 'route-review' | 'context-review' | 'planning' | 'plan-review' | 'execution-review' | 'executing' | 'verifying';
export type Terminal = 'accepted' | 'needs-review' | 'inconclusive' | 'cancelled' | 'blocked' | 'failed';
export type Stage = Phase | Terminal;
const next: Record<Phase, readonly Stage[]> = {
  created: ['classifying'], classifying: ['route-review'], 'route-review': ['context-review'],
  'context-review': ['planning'], planning: ['plan-review'], 'plan-review': ['execution-review'],
  'execution-review': ['executing'], executing: ['verifying'], verifying: ['accepted', 'needs-review', 'inconclusive'],
};
const terminals = new Set<string>(['accepted','needs-review','inconclusive','cancelled','blocked','failed']);
const earlyTerminals = new Set<string>(['cancelled','blocked','failed']);
type Metadata =
  | {kind:'document-recall';status:'approved';count:number;bytes:number;digest:string;registrationDigest:string}
  | {kind:'document-recall';status:'disabled'|'not-configured'|'unavailable'|'rejected'|'empty'}
  | { kind:'memory-recall'; status:'approved'; count:number; bytes:number; digest:string; scopeDigest:string }
  | { kind:'memory-recall'; status:'disabled'|'not-configured'|'unavailable'|'rejected'|'empty' }
  | { kind: 'effect-baseline'; files: {pathDigest:string;contentDigest:string}[] }
  | { kind: 'external-inspection' }
  | { kind: 'memory-checkpoint'; phase: 'plan'|'execution'|'verification'; entryId: string; digest: string; scopeDigest: string }
  | { kind: 'recovery'; parentId: string; parentDigest: string }
  | { kind: 'route'; recommended: 'simple'|'task'|'sdd'|'clarify'; decision: 'simple'|'task'|'sdd'|'needs-clarification'|'cancelled' }
  | { kind: 'context'; digest: string; files: number; approved: boolean }
  | { kind: 'plan'; digest: string; version: number; criteria: number; decision: 'approved'|'needs-clarification'|'cancelled' }
  | { kind: 'tool-approval'; approved: boolean }
  | { kind: 'execution'; blockedCalls: number; toolErrors: number }
  | { kind: 'verification-gate'; gate: 'test'|'disclosure'|'final-review'; approved: boolean }
  | { kind: 'test'; status: 'exit-zero'|'failed'|'error'|'skipped'|'stale'; exitCode: number|null; outputTruncated: boolean }
  | { kind: 'verification'; status: 'accepted'|'needs-review'|'cancelled'|'inconclusive'; supported: number; total: number };
type Event = { seq: number; at: string; stage: Stage } | { seq: number; at: string; metadata: Metadata };
type WorkflowRequest = RequestIdentity<'task' | 'sdd' | 'auto'>;
type Header = { schema: 1; id: string; workspace: string } |
  { schema: 2; id: string; workspace: string; requestId: string; requestRoute: WorkflowRequest['route'] };
export type WorkflowRecord = { id: string; stage: Stage; complete: boolean; effectsMayHaveOccurred: boolean; events: Event[];
  requestId?: string; requestRoute?: WorkflowRequest['route'] };

function validRequest(id: unknown, route: unknown): boolean {
  return typeof id === 'string' && ID.test(id) && (route === 'task' || route === 'sdd' || route === 'auto');
}

function validTransition(from: Stage, to: Stage): boolean {
  if (terminals.has(from)) return false;
  return earlyTerminals.has(to) || next[from as Phase].includes(to);
}
function count(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}
function metadataValid(value: unknown, stage: Stage): value is Metadata {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const m = value as Record<string, unknown>;
  const keys = (list: string[]) => Object.keys(m).length === list.length && list.every(k => Object.hasOwn(m,k));
  const one = (v: unknown, values: string[]) => typeof v === 'string' && values.includes(v);
  const digest = (v: unknown) => typeof v === 'string' && DIGEST.test(v);
  switch (m.kind) {
    case 'memory-checkpoint': return keys(['kind','phase','entryId','digest','scopeDigest']) && ((stage==='plan-review' && m.phase==='plan') || (stage==='executing' && m.phase==='execution') || (stage==='verifying' && m.phase==='verification')) && typeof m.entryId==='string' && /^[a-zA-Z0-9_-]{1,200}$/.test(m.entryId) && digest(m.digest) && digest(m.scopeDigest);
    case 'recovery': return stage === 'created' && keys(['kind','parentId','parentDigest']) && typeof m.parentId === 'string' && ID.test(m.parentId) && digest(m.parentDigest);
    case 'route': return stage === 'route-review' && keys(['kind','recommended','decision']) && one(m.recommended,['simple','task','sdd','clarify']) && one(m.decision,['simple','task','sdd','needs-clarification','cancelled']);
    case 'effect-baseline': {
      if(stage!=='execution-review'||!keys(['kind','files'])||!Array.isArray(m.files)||m.files.length>8)return false;
      const seen=new Set<string>();
      return m.files.every((row:unknown)=>{
        if(!row||typeof row!=='object'||Array.isArray(row))return false;
        const r=row as Record<string,unknown>;
        if(Object.keys(r).length!==2||!digest(r.pathDigest)||!digest(r.contentDigest)||seen.has(r.pathDigest as string))return false;
        seen.add(r.pathDigest as string);return true;
      });
    }
    case 'external-inspection': return stage==='context-review'&&keys(['kind']);
    case 'document-recall':
      return stage==='context-review'&&(m.status==='approved'
        ? keys(['kind','status','count','bytes','digest','registrationDigest'])&&count(m.count)&&Number(m.count)>=1&&Number(m.count)<=3&&count(m.bytes)&&Number(m.bytes)>0&&Number(m.bytes)<=6000&&digest(m.digest)&&digest(m.registrationDigest)
        : keys(['kind','status'])&&one(m.status,['disabled','not-configured','unavailable','rejected','empty']));
    case 'memory-recall':
      return stage==='context-review' && (m.status==='approved'
        ? keys(['kind','status','count','bytes','digest','scopeDigest'])&&count(m.count)&&Number(m.count)>=1&&Number(m.count)<=3&&count(m.bytes)&&Number(m.bytes)>0&&Number(m.bytes)<=6000&&digest(m.digest)&&digest(m.scopeDigest)
        : keys(['kind','status'])&&one(m.status,['disabled','not-configured','unavailable','rejected','empty']));
    case 'context': return stage === 'context-review' && keys(['kind','digest','files','approved']) && digest(m.digest) && count(m.files) && typeof m.approved === 'boolean';
    case 'plan': return stage === 'plan-review' && keys(['kind','digest','version','criteria','decision']) && digest(m.digest) && count(m.version) && count(m.criteria) && one(m.decision,['approved','needs-clarification','cancelled']);
    case 'tool-approval': return stage === 'executing' && keys(['kind','approved']) && typeof m.approved === 'boolean';
    case 'execution': return stage === 'executing' && keys(['kind','blockedCalls','toolErrors']) && count(m.blockedCalls) && count(m.toolErrors);
    case 'verification-gate': return stage === 'verifying' && keys(['kind','gate','approved']) && one(m.gate,['test','disclosure','final-review']) && typeof m.approved === 'boolean';
    case 'test': return stage === 'verifying' && keys(['kind','status','exitCode','outputTruncated']) && one(m.status,['exit-zero','failed','error','skipped','stale']) && (m.exitCode === null || count(m.exitCode)) && typeof m.outputTruncated === 'boolean';
    case 'verification': return stage === 'verifying' && keys(['kind','status','supported','total']) && one(m.status,['accepted','needs-review','cancelled','inconclusive']) && count(m.supported) && count(m.total) && Number(m.supported) <= Number(m.total);
    default: return false;
  }
}
function workspaceKey(cwd: string): string {
  return createHash('sha256').update(realpathSync(cwd)).digest('hex');
}
function directory(cwd: string, agentDir: string, create = false): string {
  let path = agentDir;
  for (const part of ['', 'workflows', workspaceKey(cwd)]) {
    if (part) path = join(path, part);
    if (create) mkdirSync(path, { recursive: true, mode: 0o700 });
    const info = lstatSync(path);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Directorio de workflows no permitido.');
  }
  return path;
}
function readRecord(path: string, id: string, workspace: string): WorkflowRecord {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_BYTES) throw new Error('Registro no permitido.');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  let raw: string;
  try {
    const opened = fstatSync(fd);
    if (!opened.isFile() || opened.nlink !== 1 || opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size > MAX_BYTES) throw new Error('Registro no permitido.');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let total = 0;
    while (total < buffer.length) {
      const size = readSync(fd, buffer, total, buffer.length - total, null);
      if (!size) break;
      total += size;
    }
    if (total > MAX_BYTES) throw new Error('Registro demasiado grande.');
    raw = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0,total));
  } finally { closeSync(fd); }
  if (!raw.endsWith('\n')) throw new Error('Registro incompleto o dañado; no se reutilizará.');
  let parsed: unknown[];
  try { parsed = raw.slice(0,-1).split('\n').map(line => JSON.parse(line)); }
  catch { throw new Error('Registro JSONL dañado; se conserva sin cambios.'); }
  const [header, ...events] = parsed as [Header, ...Event[]];
  if (!header || header.id !== id || header.workspace !== workspace ||
      !events.length || events.length > MAX_EVENTS) throw new Error('Registro inválido.');
  if (header.schema === 1) {
    if (Object.keys(header).length !== 3) throw new Error('Registro inválido.');
  } else if (header.schema === 2) {
    if (Object.keys(header).length !== 5 || !validRequest(header.requestId, header.requestRoute) || header.requestId === id)
      throw new Error('Registro inválido.');
  } else throw new Error('Registro inválido.');
  let stage: Stage = 'created';
  for (const [i, e] of events.entries()) {
    if (!e || e.seq !== i || typeof e.at !== 'string' || !Number.isFinite(Date.parse(e.at)) || Object.keys(e).length !== 3) throw new Error('Evento inválido.');
    if (i === 0) { if (!('stage' in e) || e.stage !== 'created') throw new Error('Inicio inválido.'); continue; }
    if ('stage' in e) {
      if (!validTransition(stage, e.stage)) throw new Error('Transición inválida.');
      stage = e.stage;
    } else if (!metadataValid(e.metadata, stage)) throw new Error('Metadatos inválidos.');
  }
  // Keep the schema-1 record's serialized shape unchanged: recovery digests depend on it.
  return { id, stage, complete: terminals.has(stage), effectsMayHaveOccurred: events.some(e => 'stage' in e ? (e.stage === 'executing' || e.stage === 'verifying') : e.metadata.kind==='external-inspection'), events,
    ...(header.schema === 2 ? { requestId: header.requestId, requestRoute: header.requestRoute } : {}) };
}

export function inspectWorkflow(cwd: string, agentDir: string, id: string): WorkflowRecord {
  if (!ID.test(id)) throw new Error('ID de workflow inválido.');
  return readRecord(join(directory(cwd,agentDir), id + '.jsonl'), id, workspaceKey(cwd));
}

export function listWorkflows(cwd: string, agentDir: string) {
  let dir: string;
  try { dir = directory(cwd, agentDir); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
  return readdirSync(dir).filter(name => name.endsWith('.jsonl') && ID.test(name.slice(0,-6)))
    .flatMap(name => {
      try { return [{ id: name.slice(0,-6), mtime: lstatSync(join(dir,name)).mtimeMs }]; }
      catch { return []; }
    })
    .sort((a,b) => b.mtime-a.mtime).slice(0,50).map(({id}) => {
      try { const record = inspectWorkflow(cwd,agentDir,id); return { id, stage: record.stage, complete: record.complete, effectsMayHaveOccurred: record.effectsMayHaveOccurred, hasCheckpoint: record.events.some(e => 'metadata' in e && e.metadata.kind === 'memory-checkpoint'),
        ...(record.requestId ? { requestId: record.requestId, requestRoute: record.requestRoute } : {}) }; }
      catch { return { id, stage: 'unreadable', complete: false }; }
    });
}

/** One writer per new UUID. A failed write stops further transitions, never permits replay. */
export function createWorkflowJournal(cwd: string, agentDir: string, request?: WorkflowRequest) {
  const id = randomUUID();
  // Capture only correlation metadata, never the prompt or caller-provided extra fields.
  const correlation = request ? { requestId: request.id, requestRoute: request.route } : undefined;
  if (correlation && (!validRequest(correlation.requestId, correlation.requestRoute) || correlation.requestId === id))
    throw new Error('Identidad de solicitud inválida para workflow.');
  const path = join(directory(cwd, agentDir, true), id + '.jsonl');
  const workspace = workspaceKey(cwd);
  const header: Header = correlation ? { schema: 2, id, workspace, ...correlation } : { schema: 1, id, workspace };
  const fd = openSync(path, 'wx', 0o600);
  let stage: Stage = 'created';
  let seq = 0, bytes = 0, closed = false, broken = false;
  const append = (data: unknown) => {
    if (closed || broken) throw new Error('Registro de workflow no disponible.');
    const line = JSON.stringify(data) + '\n';
    if (bytes + Buffer.byteLength(line) > MAX_BYTES) { broken = true; throw new Error('Límite de registro alcanzado.'); }
    try {
      writeFileSync(fd, line, 'utf8');
      fsyncSync(fd);
      bytes += Buffer.byteLength(line);
    } catch (error) { broken = true; throw error; }
  };
  const event = (payload: { stage: Stage } | { metadata: Metadata }) => {
    if (seq >= MAX_EVENTS) { broken = true; throw new Error('Límite de eventos alcanzado.'); }
    append({ seq, at: new Date().toISOString(), ...payload });
    seq++;
  };
  try { append(header); event({stage}); } catch (error) { closeSync(fd); throw error; }
  return {
    id,
    transition(to: Stage) {
      if (!validTransition(stage,to)) throw new Error('Transición de workflow inválida.');
      event({ stage: to }); stage = to;
    },
    record(metadata: Metadata) {
      if (!metadataValid(metadata,stage)) throw new Error('Metadatos de workflow inválidos.');
      event({ metadata });
    },
    finish(to: Terminal) { if (!terminals.has(stage)) { if (!validTransition(stage,to)) throw new Error('Cierre inválido.'); event({stage:to}); stage=to; } },
    close() { if (!closed) { closed = true; closeSync(fd); } },
  };
}
export type WorkflowJournal = ReturnType<typeof createWorkflowJournal>;
