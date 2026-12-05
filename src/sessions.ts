import { createHash } from 'node:crypto';
import { mkdirSync, readSync, readdirSync, realpathSync, lstatSync, openSync, fstatSync, closeSync, constants } from 'node:fs';
import { join } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';

export type SessionMode = 'memory' | 'persist' | 'continue';

export function parseSessionArgs(args: readonly string[]): { mode: SessionMode; promptArgs: string[]; skillPath?: string; mcpName?: string } {
  let mode: SessionMode = 'memory';
  let skillPath: string | undefined;
  let mcpName: string | undefined;
  let index = 0;
  while (index < args.length) {
    const arg = args[index];
    if (arg === '--') return { mode, promptArgs: args.slice(index + 1), ...(skillPath ? { skillPath } : {}), ...(mcpName ? { mcpName } : {}) };
    if (arg === '--help' || arg === '-h') return { mode, promptArgs: args.slice(index), ...(skillPath ? { skillPath } : {}), ...(mcpName ? { mcpName } : {}) };
    if (!arg.startsWith('-') || arg === '-') break;
    if (arg === '--mcp') {
      if (mcpName || !args[index + 1] || args[index + 1].startsWith('-')) throw new Error('Indicá un solo servidor después de --mcp.');
      mcpName = args[index + 1];
      index += 2;
      continue;
    }
    if (arg === '--skill') {
      if (skillPath || !args[index + 1] || args[index + 1].startsWith('-')) throw new Error('Indicá una sola ruta de skill después de --skill.');
      skillPath = args[index + 1];
      index += 2;
      continue;
    }
    if (arg !== '--persist' && arg !== '--continue') {
      throw new Error(`Opción desconocida: ${arg}. Usá --persist, --continue, --skill o --mcp.`);
    }
    if (mode !== 'memory') throw new Error('Elegí solo una opción de sesión.');
    mode = arg === '--persist' ? 'persist' : 'continue';
    index++;
  }
  return { mode, promptArgs: args.slice(index), ...(skillPath ? { skillPath } : {}), ...(mcpName ? { mcpName } : {}) };
}

const MAX_SESSION_BYTES=16*1024*1024;
function sessionDirectory(path:string,create:boolean) {
  if(create)mkdirSync(path,{recursive:true,mode:0o700});
  const s=lstatSync(path);
  if(!s.isDirectory() || s.isSymbolicLink() || (typeof process.getuid==='function' && s.uid!==process.getuid()) ||
    (process.platform!=='win32' && (s.mode&0o022)!==0))throw new Error('No se pudo acceder al directorio de sesiones. Revisá sus permisos.');
}
function sessionFile(path:string) {
  const s=lstatSync(path);
  if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>MAX_SESSION_BYTES||
    (typeof process.getuid==='function'&&s.uid!==process.getuid())||
    (process.platform!=='win32'&&(s.mode&0o022)!==0))throw new Error('invalid');
  return s;
}
function readSession(path:string):string {
  const before=sessionFile(path);
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const opened=fstatSync(fd);
    if(!opened.isFile()||opened.nlink!==1||opened.dev!==before.dev||opened.ino!==before.ino||opened.size!==before.size)throw new Error('invalid');
    const buffer=Buffer.alloc(opened.size);let used=0;
    while(used<buffer.length){const n=readSync(fd,buffer,used,buffer.length-used,null);if(n===0)throw new Error('invalid');used+=n;}
    const contents=new TextDecoder('utf-8',{fatal:true}).decode(buffer);
    const after=sessionFile(path);
    if(after.dev!==before.dev||after.ino!==before.ino||after.size!==before.size||after.mtimeMs!==before.mtimeMs||Buffer.byteLength(contents)>MAX_SESSION_BYTES)throw new Error('invalid');
    return contents;
  }finally{closeSync(fd);}
}
export async function createSessionManager(cwd: string, agentDir: string, mode: SessionMode): Promise<SessionManager> {
  if (mode === 'memory') return SessionManager.inMemory(cwd);
  const workspace = realpathSync(cwd);
  const key = createHash('sha256').update(workspace).digest('hex');
  const sessionDir = join(agentDir, 'sessions', key);
  if (mode === 'continue') {
    let files: string[];
    try {
      sessionDirectory(agentDir,false);
      sessionDirectory(join(agentDir,'sessions'),false);
      sessionDirectory(sessionDir,false);
      files = readdirSync(sessionDir).filter(file => file.endsWith('.jsonl'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        try {
          if (!lstatSync(join(agentDir, 'sessions')).isDirectory()) throw new Error('invalid directory');
        } catch (parentError) {
          if ((parentError as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw new Error('No se pudo acceder al directorio de sesiones. Revisá sus permisos.');
          }
        }
        throw new Error('No hay una sesión guardada para este workspace. Iniciá una con --persist.');
      }
      throw new Error('No se pudo acceder al directorio de sesiones. Revisá sus permisos.');
    }
    if (!files.length) throw new Error('No hay una sesión guardada para este workspace. Iniciá una con --persist.');
    try {
      const latest = files.map(file => {
        const path = join(sessionDir, file);
        return { path, mtime: sessionFile(path).mtimeMs };
      }).sort((a, b) => b.mtime - a.mtime)[0].path;
      const contents = readSession(latest);
      const lines = contents.split('\n').filter(line => line.trim());
      if (!lines.length) throw new Error('invalid');
      const entries: unknown[] = lines.map(line => JSON.parse(line));
      if (entries.some(entry => !entry || typeof entry !== 'object' || Array.isArray(entry) || typeof (entry as { type?: unknown }).type !== 'string')) throw new Error('invalid');
      const header = entries[0] as { type?: unknown; id?: unknown; cwd?: unknown };
      if (header.type !== 'session' || typeof header.id !== 'string' || typeof header.cwd !== 'string' || realpathSync(header.cwd) !== workspace) throw new Error('invalid');
      return SessionManager.open(latest, sessionDir);
    } catch (error) {
      if (['EACCES', 'EPERM', 'EBUSY', 'EIO'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        throw new Error('No se pudo leer la sesión más reciente. Revisá sus permisos y disponibilidad.');
      }
      throw new Error('La sesión más reciente está dañada o no corresponde a este workspace. Se conservó el archivo sin cambios.');
    }
  }
  sessionDirectory(agentDir,true);
  sessionDirectory(join(agentDir,'sessions'),true);
  sessionDirectory(sessionDir,true);
  return SessionManager.create(workspace, sessionDir);
}
