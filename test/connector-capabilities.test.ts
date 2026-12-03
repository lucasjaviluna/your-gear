import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCapabilityCheck, requireCapability, resolveCapability, resolveMemoryCapability } from '../src/connectors/capabilities.ts';

function fixture(t: { after: (fn: () => void) => void }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'gear-capabilities-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'workspace'), agentDir = join(root, 'user');
  mkdirSync(cwd); mkdirSync(agentDir);
  const marker = join(root, 'started'), script = join(root, 'openspec.js'), database = join(root, 'memory.sqlite');
  writeFileSync(script, 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ',"started")');
  writeFileSync(database, 'fixture');
  const put = (file: string, value: unknown) => writeFileSync(join(agentDir, file), JSON.stringify(value));
  const server = { command: process.execPath, args: [script, 'PRIVATE_ARG'], tools: ['search'] };
  const memory = { provider: 'ytk', command: process.execPath, database, project: 'PRIVATE_PROJECT' };
  return { cwd, agentDir, marker, script, put, server, memory };
}

test('required and optional missing capabilities have different outcomes', t => {
  const f = fixture(t);
  assert.equal(resolveCapability(f, { kind: 'memory', requirement: 'required' }).outcome, 'blocked');
  const optional = resolveCapability(f, { kind: 'memory', requirement: 'optional' });
  assert.equal(optional.status, 'not-configured');
  assert.equal(optional.outcome, 'degraded');
  assert.equal(resolveCapability(f, { kind: 'mcp', requirement: 'required', name: 'missing' }).status, 'not-configured');
  assert.equal(resolveCapability(f, { kind: 'mcp', requirement: 'required' }).status, 'selection-required');
  assert.equal(resolveCapability(f, { kind: 'sdd', requirement: 'required' }).status, 'selection-required');
  assert.throws(() => requireCapability(f, { kind: 'memory', requirement: 'required' }), /no resuelta/);
});

test('configured selections report bounded scopes, never authorize or run', t => {
  const f = fixture(t);
  f.put('memory.json', { workspaces: { [f.cwd]: f.memory } });
  f.put('mcp.json', { fixture: f.server });
  const memory = resolveMemoryCapability(f, 'optional');
  const mcp = resolveCapability(f, { kind: 'mcp', requirement: 'required', name: 'fixture' });
  const sdd = resolveCapability(f, { kind: 'sdd', requirement: 'required', script: f.script, change: 'add-retry' });
  assert.equal(memory.config?.project, f.memory.project);
  assert.equal(memory.resolution.scope, 'workspace-memory');
  assert.equal(mcp.scope, 'explicit-server-tool-allowlist');
  assert.equal(mcp.toolCount, 1);
  assert.equal(sdd.scope, 'workspace-change');
  assert.equal(sdd.provenance, 'explicit-selection');
  for (const result of [memory.resolution, mcp, sdd]) {
    assert.equal(result.outcome, 'eligible');
    assert.equal(result.trust, 'unverified');
    assert.equal(result.approvalRequired, true);
    assert.equal(result.checked, 'configuration-only');
    assert.doesNotMatch(JSON.stringify(result), /PRIVATE_|openspec\.js|memory\.sqlite/);
  }
  assert.equal(existsSync(f.marker), false);
});

test('global and individual denials take precedence over registry errors', t => {
  const f = fixture(t);
  f.put('connectors.json', { schema: 1, memory: false, mcp: false, sdd: false, mcpServers: { fixture: true } });
  writeFileSync(join(f.agentDir, 'mcp.json'), 'broken');
  writeFileSync(join(f.agentDir, 'memory.json'), 'broken');
  assert.equal(resolveMemoryCapability(f, 'optional').config, undefined);
  assert.equal(resolveCapability(f, { kind: 'memory', requirement: 'optional' }).status, 'disabled');
  assert.equal(resolveCapability(f, { kind: 'mcp', requirement: 'required', name: 'fixture' }).status, 'disabled');
  assert.throws(() => requireCapability(f, { kind: 'sdd', requirement: 'required' }), /deshabilitado/);
  f.put('connectors.json', { schema: 1, mcpServers: { fixture: false } });
  f.put('mcp.json', { fixture: f.server, other: f.server });
  assert.equal(resolveCapability(f, { kind: 'mcp', requirement: 'required', name: 'fixture' }).status, 'disabled');
  assert.equal(resolveCapability(f, { kind: 'mcp', requirement: 'required', name: 'other' }).outcome, 'eligible');
  assert.equal(existsSync(f.marker), false);
});

test('malformed policy fails closed and errors are sanitized', t => {
  const f = fixture(t);
  f.put('connectors.json', { schema: 1, memory: 'PRIVATE_VALUE' });
  const result = resolveCapability(f, { kind: 'memory', requirement: 'optional' });
  assert.equal(result.status, 'invalid-policy');
  assert.equal(result.outcome, 'degraded');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_VALUE/);
  assert.throws(() => requireCapability(f, { kind: 'mcp', requirement: 'required', name: 'fixture' }), /connectors.json inválido/);
  f.put('connectors.json', { schema: 1 });
  f.put('mcp.json', { fixture: { command: 'PRIVATE_VALUE' }, other: f.server });
  assert.equal(resolveCapability(f, { kind: 'mcp', requirement: 'required', name: 'fixture' }).status, 'invalid-registration');
  assert.equal(resolveCapability(f, { kind: 'mcp', requirement: 'required', name: 'other' }).outcome, 'eligible');
  assert.equal(resolveCapability(f, { kind: 'mcp', requirement: 'required', name: 'bad__name' }).status, 'invalid-selection');
  assert.equal(resolveCapability(f, { kind: 'sdd', requirement: 'required', script: f.script, change: '../bad' }).status, 'invalid-selection');
  assert.equal(resolveCapability(f, { kind: 'sdd', requirement: 'required', script: join(f.cwd, 'missing.js'), change: 'valid' }).status, 'invalid-selection');
});

test('memory resolution is scoped to canonical workspace and cannot be enabled locally', t => {
  const f = fixture(t);
  f.put('memory.json', { workspaces: { [f.cwd]: f.memory } });
  const other = join(f.cwd, 'other'); mkdirSync(other);
  assert.equal(resolveCapability({ cwd: other, agentDir: f.agentDir }, { kind: 'memory', requirement: 'required' }).status, 'not-configured');
  f.put('connectors.json', { schema: 1, memory: false });
  mkdirSync(join(f.cwd, '.your-gear'));
  writeFileSync(join(f.cwd, '.your-gear', 'connectors.json'), '{"schema":1,"memory":true}');
  assert.equal(resolveCapability(f, { kind: 'memory', requirement: 'required' }).outcome, 'blocked');
});

test('check CLI parser accepts only explicit selections', () => {
  assert.deepEqual(parseCapabilityCheck(['memory']), { kind: 'memory', requirement: 'required' });
  assert.deepEqual(parseCapabilityCheck(['--optional', 'mcp', 'fixture']), { kind: 'mcp', requirement: 'optional', name: 'fixture' });
  assert.deepEqual(parseCapabilityCheck(['sdd', '/path/openspec.js', 'change']), { kind: 'sdd', requirement: 'required', script: '/path/openspec.js', change: 'change' });
  for (const args of [[], ['mcp'], ['sdd','script'], ['memory','extra'], ['--optional','unknown']]) {
    assert.throws(() => parseCapabilityCheck(args), /Uso:/);
  }
});
