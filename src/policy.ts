import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export type Decision = { type: 'allow' | 'ask' | 'deny'; reason: string };
export type ToolCall = { toolName: string; input: unknown; cwd: string };
export type Approval = (description: string) => Promise<boolean>;

// Initial conservative list. This is NOT a sandbox or a complete DLP system.
const PROTECTED = new Set([
  '.git', '.ssh', '.pi', '.your-gear', '.ytk-memory', '.ytk-memory.json', '.aws', '.config',
  '.env', '.npmrc', '.netrc', '.pypirc', 'auth.json', 'credentials',
]);

function isProtected(path: string, cwd: string): boolean {
  return relative(cwd, path).split(sep).some(
    part => PROTECTED.has(part.toLowerCase()) || part.toLowerCase().startsWith('.env.'),
  );
}

/** Reject ambiguous SDK/OS aliases, every symlink/junction, special file and
 * hardlink. Resolve only within the lexical workspace, then check canonical
 * names as well. This is a best-effort check, not an OS confinement boundary. */
function workspaceSnapshot(cwd: string, requested: string): { path: string; stamp: string } | undefined {
  try {
    if (!requested || requested !== requested.trim() || /^[@~]/.test(requested) ||
        /[\u0000-\u001f\u007f-\u009f\u00a0\u2000-\u200f\u2028-\u202f\u2060-\u206f\u3000\ufeff]/u.test(requested)) return undefined;
    if (process.platform !== 'win32' && requested.includes('\\')) return undefined;
    const components = requested.split(/[\\/]/);
    if (components.includes('..') || components.some(part => part !== '.' && /[ .]$/.test(part))) return undefined;
    if (process.platform === 'win32' && (
        /^(?:\\\\|\/\/)/.test(requested) || /:/.test(requested.replace(/^[A-Za-z]:[\\/]/, '')) ||
        components.some(part => /[<>|"*?]/.test(part) || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(part)))) return undefined;
    const root = realpathSync(cwd);
    const rel = relative(resolve(cwd), resolve(cwd, requested));
    if (!rel || isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || isProtected(resolve(root, rel), root)) return undefined;
    const parts = rel.split(sep);
    // Windows may expose the trusted workspace root via an 8.3 path (e.g.
    // RUNNER~1). Reject aliases in the untrusted suffix, not the root prefix.
    if (process.platform === 'win32' && parts.some(part => part.includes('~'))) return undefined;
    const rootStat = lstatSync(root);
    if (!rootStat.isDirectory()) return undefined;
    const stamps: unknown[] = [[rootStat.dev, rootStat.ino]];
    let current = root;
    let missing = false;
    for (const [i, part] of parts.entries()) {
      current = resolve(current, part);
      if (missing) continue;
      let s;
      try { s = lstatSync(current); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return undefined;
        missing = true;
        stamps.push(['missing', i]);
        continue;
      }
      const leaf = i === parts.length - 1;
      if (s.isSymbolicLink() || (leaf ? !s.isFile() || s.nlink !== 1 : !s.isDirectory())) return undefined;
      const canonical = realpathSync(current);
      const canonicalRel = relative(root, canonical);
      if (isAbsolute(canonicalRel) || canonicalRel === '..' || canonicalRel.startsWith('..' + sep) || isProtected(canonical, root)) return undefined;
      stamps.push(leaf ? [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs, s.mode, s.nlink] : [s.dev, s.ino, s.mode]);
    }
    return { path: current, stamp: JSON.stringify(stamps) };
  } catch { return undefined; }
}

function safeWorkspacePath(cwd: string, requested: string): string | undefined {
  return workspaceSnapshot(cwd, requested)?.path;
}

export function decideTool({ toolName, input, cwd }: ToolCall, allowedMcp: readonly string[] = []): Decision {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { type: 'deny', reason: 'Argumentos inválidos' };
  }
  const args = input as Record<string, unknown>;
  if (['read', 'write', 'edit'].includes(toolName)) {
    if (typeof args.path !== 'string' || !args.path.trim()) {
      return { type: 'deny', reason: 'Ruta inválida' };
    }
    const path = safeWorkspacePath(cwd, args.path);
    if (!path) return { type: 'deny', reason: 'Ruta protegida, inaccesible o fuera del workspace' };
    if (toolName === 'read') return { type: 'allow', reason: 'Lectura dentro del workspace' };
    if (toolName === 'write') {
      if (typeof args.content !== 'string') return { type: 'deny', reason: 'Contenido inválido' };
      return { type: 'ask', reason: `write: ${JSON.stringify(path)}\nContenido propuesto: ${JSON.stringify(args.content)}` };
    }
    if (args.edits !== undefined && (args.oldText !== undefined || args.newText !== undefined)) {
      return { type: 'deny', reason: 'Contenido de edición ambiguo' };
    }
    const edits = Array.isArray(args.edits) ? args.edits :
      typeof args.oldText === 'string' && typeof args.newText === 'string'
        ? [{ oldText: args.oldText, newText: args.newText }] : [];
    if (!edits.length || !edits.every(edit => edit && typeof edit === 'object' &&
        typeof edit.oldText === 'string' && typeof edit.newText === 'string')) {
      return { type: 'deny', reason: 'Contenido de edición inválido' };
    }
    const preview = edits.map((edit, index) =>
      `Cambio ${index + 1}:\nTexto a reemplazar: ${JSON.stringify(edit.oldText)}\nTexto propuesto: ${JSON.stringify(edit.newText)}`,
    ).join('\n');
    return { type: 'ask', reason: `edit: ${JSON.stringify(path)}\n${preview}` };
  }
  if (toolName === 'bash') {
    if (typeof args.command !== 'string' || !args.command.trim()) {
      return { type: 'deny', reason: 'Comando inválido' };
    }
    return { type: 'ask', reason: `bash (cwd=${JSON.stringify(cwd)}): ${JSON.stringify(args.command)}` };
  }
  if (toolName.startsWith('mcp__') && allowedMcp.includes(toolName)) {
    return { type: 'ask', reason: `MCP ${toolName}: ${JSON.stringify(args)}` };
  }
  return { type: 'deny', reason: 'Herramienta no autorizada' };
}

export async function authorizeTool(call: ToolCall, approve: Approval, allowedMcp: readonly string[] = []): Promise<{ block: true; reason: string } | undefined> {
  try {
    const decision = decideTool(call, allowedMcp);
    if (decision.type === 'allow') return undefined;
    if (decision.type === 'deny') return { block: true, reason: decision.reason };
    const input = JSON.stringify(call.input);
    const requested = (call.input as Record<string, unknown>).path;
    const fileTool = call.toolName === 'write' || call.toolName === 'edit';
    const before = fileTool && typeof requested === 'string' ? workspaceSnapshot(call.cwd, requested) : undefined;
    if (fileTool && !before) return { block: true, reason: 'Ruta no segura antes de la aprobación' };
    if (!await approve(decision.reason)) return { block: true, reason: 'El usuario rechazó la operación' };
    const current = decideTool(call, allowedMcp);
    const after = fileTool && typeof requested === 'string' ? workspaceSnapshot(call.cwd, requested) : undefined;
    if (current.type !== 'ask' || current.reason !== decision.reason || JSON.stringify(call.input) !== input ||
        (fileTool && (!after || after.path !== before?.path || after.stamp !== before?.stamp))) {
      return { block: true, reason: 'La operación cambió durante la aprobación' };
    }
    return undefined;
  } catch {
    return { block: true, reason: 'No fue posible solicitar o validar la aprobación' };
  }
}
