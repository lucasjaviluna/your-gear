import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error('Ejecutá este smoke mediante npm run pack:check.');

function npm(args, cwd, expectedStatus = 0, extraEnv = {}) {
  const result = spawnSync(process.execPath, [npmCli, ...args], {
    cwd, encoding: 'utf8', timeout: 180000, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: '1', ...extraEnv },
  });
  if (result.error) throw result.error;
  assert.equal(result.status, expectedStatus,
    `npm ${args[0]}: estado inesperado ${result.status}\n${result.stderr}`);
  return result;
}

const temp = mkdtempSync(join(tmpdir(), 'your-gear-pack-'));
try {
  const packed = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--pack-destination', temp], root).stdout);
  assert.equal(packed.length, 1);
  assert.equal(packed[0].name, manifest.name);
  assert.equal(packed[0].version, manifest.version);
  const files = new Set(packed[0].files.map(file => file.path));
  for (const required of ['package.json', 'README.md', 'dist/cli.js', 'dist/direct-request.js', 'dist/request.js', 'dist/request-lifecycle.js', 'dist/reliability/failure.js', 'dist/reliability/deadline.js', 'dist/reliability/operation-budget.js', 'dist/connectors/policy.js', 'dist/connectors/mcp-config.js', 'dist/connectors/registry.js', 'dist/connectors/capabilities.js', 'dist/connectors/lifecycle.js', 'dist/connectors/probe.js', 'dist/auto-request.js', 'dist/config.js', 'dist/openspec-inspect.js', 'dist/openspec-review.js', 'dist/openspec-plan.js', 'dist/assessment.js', 'dist/assessment-agent.js', 'dist/planner-agent.js', 'dist/plan.js', 'dist/tool-free-agent.js', 'dist/context-engine.js', 'dist/task-orchestrator.js', 'dist/executor-agent.js', 'dist/verification-evidence.js', 'dist/verification.js', 'dist/verifier-agent.js', 'dist/workflow-journal.js', 'dist/workflow-recovery.js', 'dist/memory/provider.js', 'dist/memory/config.js', 'dist/memory/ytk.js', 'dist/memory/commands.js', 'dist/memory/checkpoint.js', 'dist/memory/workflow-memory.js', 'docs/references.md']) {
    assert.ok(files.has(required), `Falta en el tarball: ${required}`);
  }
  for (const file of files) {
    assert.ok(file === 'package.json' || file === 'README.md' || file.startsWith('dist/') || file.startsWith('docs/'),
      `Entrada inesperada: ${file}`);
  }
  const tarball = resolve(temp, packed[0].filename);
  const workspace = join(temp, 'workspace with spaces');
  mkdirSync(workspace);
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({
    name: 'your-gear-smoke', private: true, scripts: { smoke: 'your-gear' },
  }));
  npm(['install', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock', tarball], workspace);

  const installed = JSON.parse(readFileSync(join(workspace, 'node_modules', 'your-gear', 'package.json'), 'utf8'));
  assert.equal(installed.version, manifest.version);
  assert.equal(installed.bin['your-gear'], 'dist/cli.js');

  // An invalid project config ensures informational flags do not load settings.
  mkdirSync(join(workspace, '.your-gear'));
  writeFileSync(join(workspace, '.your-gear', 'config.json'), '{ invalid JSON');
  const invoke = (args, status = 0) => npm(['run', '--silent', 'smoke', '--', ...args], workspace, status);
  assert.match(invoke(['--help']).stdout, /Uso: your-gear/);
  assert.match(invoke(['-h']).stdout, /Uso: your-gear/);
  assert.equal(invoke(['--version']).stdout.trim(), manifest.version);
  const invalidDeadline = npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{YOUR_GEAR_TIMEOUT_MS:'invalid'});
  assert.match(invalidDeadline.stderr, /YOUR_GEAR_TIMEOUT_MS/);
  assert.match(invalidDeadline.stderr, /"code":"invalid-configuration"/);
  const invalidBudget = npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{YOUR_GEAR_MAX_MODEL_ATTEMPTS:'0'});
  assert.match(invalidBudget.stderr,/YOUR_GEAR_MAX_MODEL_ATTEMPTS/);
  assert.match(invalidBudget.stderr,/"code":"invalid-configuration"/);
  const invalidOperationTimeout = npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{YOUR_GEAR_OPERATION_TIMEOUT_MS:'invalid'});
  assert.match(invalidOperationTimeout.stderr,/YOUR_GEAR_OPERATION_TIMEOUT_MS/);
  assert.match(npm(['run','--silent','smoke','--','--version'],workspace,0,{YOUR_GEAR_MAX_MODEL_ATTEMPTS:'0'}).stdout.trim(),new RegExp('^'+manifest.version.replaceAll('.','\\.')+'
  assert.match(npm(['run','--silent','smoke','--','--help'],workspace,0,{YOUR_GEAR_TIMEOUT_MS:'invalid'}).stdout,/Uso: your-gear/);
  // Semantic classification requires a model. CI validates early error paths without credentials.
  assert.match(invoke(['--analyze-only', 'Agregar permisos por rol'], 1).stderr, /JSON inválida/);
  assert.match(invoke(['--analyze-only', '--mcp', 'fixture', 'hola'], 1).stderr, /no admite otras opciones/);
  assert.match(invoke(['--analyze-only'], 1).stderr, /Uso/);
  assert.match(invoke(['--review-route', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--auto', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['openspec','plan','missing.js','demo','proposal','design','tasks','spec'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['openspec','review','missing.js','demo','proposal','design','tasks','spec'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['openspec','inspect','missing.js','demo'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['openspec','run','missing.js','demo'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['openspec','apply','missing.js','demo'],1).stderr,/Uso:/);
  assert.match(invoke(['--plan', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--run-task', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--run-task', '--record', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--run-task', '--memory', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--recover', 'a3c179b2-14c2-4e87-9e21-201fa6b17c21'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['workflow', '../other'], 1).stderr, /ID de workflow inválido/);
  assert.match(invoke(['--recover', 'a3c179b2-14c2-4e87-9e21-201fa6b17c21', 'pendiente'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--run-task', '--verify-test', 'example.test.js', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--plan', '--context', 'README.md', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--invalid-option'], 1).stderr, /Opción desconocida/);
  // Invoke the installed CLI without a TTY, with a registered local server
  // that would create a marker immediately if it ever started.
  const home = join(temp, 'isolated-home');
  const agent = join(home, '.your-gear');
  mkdirSync(agent, { recursive: true });
  const memoryStatus = npm(['run','--silent','smoke','--','memory','status'], workspace, 0, { HOME: home, USERPROFILE: home });
  assert.deepEqual(JSON.parse(memoryStatus.stdout), { status: 'disabled' });
  const isolated = { HOME: home, USERPROFILE: home };
  const inventory = () => JSON.parse(npm(['run','--silent','smoke','--','connectors','list'],workspace,0,isolated).stdout);
  assert.equal(inventory().memory.status,'not-configured');
  assert.equal(inventory().sdd.status,'selection-required');
  const check = (args, status) => JSON.parse(npm(['run','--silent','smoke','--','connectors','check',...args],workspace,status,isolated).stdout);
  assert.equal(check(['memory'],1).outcome,'blocked');
  assert.equal(check(['--optional','memory'],0).outcome,'degraded');
  const probe = (args,status) => JSON.parse(npm(['run','--silent','smoke','--','connectors','probe',...args],workspace,status,isolated).stdout);
  assert.equal(probe(['memory'],1).status,'not-eligible');
  assert.equal(probe(['--optional','memory'],0).outcome,'degraded');
  assert.equal(check(['sdd','missing.js','demo'],1).status,'invalid-selection');
  writeFileSync(join(agent,'connectors.json'),JSON.stringify({schema:1,memory:false,mcp:false,sdd:false}));
  const disabled = inventory();
  assert.equal(disabled.memory.status,'disabled');
  assert.equal(disabled.mcp.status,'disabled');
  assert.equal(disabled.sdd.status,'disabled');
  assert.equal(check(['--optional','memory'],0).status,'disabled');
  assert.equal(probe(['--optional','memory'],0).resolution.status,'disabled');
  assert.match(npm(['run','--silent','smoke','--','openspec','inspect','missing.js','demo'],workspace,1,isolated).stderr,/deshabilitado/);
  rmSync(join(agent,'connectors.json'));
  const history = npm(['run', '--silent', 'smoke', '--', 'workflows'], workspace, 0, { HOME: home, USERPROFILE: home });
  assert.deepEqual(JSON.parse(history.stdout), []);
  assert.equal(existsSync(join(agent, 'workflows')), false);
  const marker = join(temp, 'mcp-started.txt');
  const server = join(temp, 'server.cjs');
  writeFileSync(server, "require('node:fs').writeFileSync(process.argv[2], 'started');");
  writeFileSync(join(agent, 'mcp.json'), JSON.stringify({
    fixture: { command: process.execPath, args: [server, marker], tools: ['effect'] },
  }));
  assert.equal(probe(['mcp','fixture'],1).status,'interactive-required');
  assert.equal(probe(['--optional','mcp','fixture'],0).outcome,'degraded');
  assert.equal(existsSync(marker),false,'El diagnóstico no debe iniciar MCP sin TTY');
  const denied = npm(['run', '--silent', 'smoke', '--', '--mcp', 'fixture', 'hola'], workspace, 1,
    { HOME: home, USERPROFILE: home });
  assert.match(denied.stderr, /MCP requiere una terminal interactiva/);
  assert.equal(existsSync(marker), false, 'El servidor MCP no debe iniciarse sin TTY');
  console.log(`Paquete ${manifest.name}@${manifest.version}: instalación y smoke OK (${process.platform}).`);
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
));
  assert.match(npm(['run','--silent','smoke','--','--help'],workspace,0,{YOUR_GEAR_TIMEOUT_MS:'invalid'}).stdout,/Uso: your-gear/);
  // Semantic classification requires a model. CI validates early error paths without credentials.
  assert.match(invoke(['--analyze-only', 'Agregar permisos por rol'], 1).stderr, /JSON inválida/);
  assert.match(invoke(['--analyze-only', '--mcp', 'fixture', 'hola'], 1).stderr, /no admite otras opciones/);
  assert.match(invoke(['--analyze-only'], 1).stderr, /Uso/);
  assert.match(invoke(['--review-route', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--auto', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['openspec','plan','missing.js','demo','proposal','design','tasks','spec'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['openspec','review','missing.js','demo','proposal','design','tasks','spec'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['openspec','inspect','missing.js','demo'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['openspec','run','missing.js','demo'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['openspec','apply','missing.js','demo'],1).stderr,/Uso:/);
  assert.match(invoke(['--plan', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--run-task', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--run-task', '--record', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--run-task', '--memory', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--recover', 'a3c179b2-14c2-4e87-9e21-201fa6b17c21'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['workflow', '../other'], 1).stderr, /ID de workflow inválido/);
  assert.match(invoke(['--recover', 'a3c179b2-14c2-4e87-9e21-201fa6b17c21', 'pendiente'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--run-task', '--verify-test', 'example.test.js', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--plan', '--context', 'README.md', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--invalid-option'], 1).stderr, /Opción desconocida/);
  // Invoke the installed CLI without a TTY, with a registered local server
  // that would create a marker immediately if it ever started.
  const home = join(temp, 'isolated-home');
  const agent = join(home, '.your-gear');
  mkdirSync(agent, { recursive: true });
  const memoryStatus = npm(['run','--silent','smoke','--','memory','status'], workspace, 0, { HOME: home, USERPROFILE: home });
  assert.deepEqual(JSON.parse(memoryStatus.stdout), { status: 'disabled' });
  const isolated = { HOME: home, USERPROFILE: home };
  const inventory = () => JSON.parse(npm(['run','--silent','smoke','--','connectors','list'],workspace,0,isolated).stdout);
  assert.equal(inventory().memory.status,'not-configured');
  assert.equal(inventory().sdd.status,'selection-required');
  const check = (args, status) => JSON.parse(npm(['run','--silent','smoke','--','connectors','check',...args],workspace,status,isolated).stdout);
  assert.equal(check(['memory'],1).outcome,'blocked');
  assert.equal(check(['--optional','memory'],0).outcome,'degraded');
  const probe = (args,status) => JSON.parse(npm(['run','--silent','smoke','--','connectors','probe',...args],workspace,status,isolated).stdout);
  assert.equal(probe(['memory'],1).status,'not-eligible');
  assert.equal(probe(['--optional','memory'],0).outcome,'degraded');
  assert.equal(check(['sdd','missing.js','demo'],1).status,'invalid-selection');
  writeFileSync(join(agent,'connectors.json'),JSON.stringify({schema:1,memory:false,mcp:false,sdd:false}));
  const disabled = inventory();
  assert.equal(disabled.memory.status,'disabled');
  assert.equal(disabled.mcp.status,'disabled');
  assert.equal(disabled.sdd.status,'disabled');
  assert.equal(check(['--optional','memory'],0).status,'disabled');
  assert.equal(probe(['--optional','memory'],0).resolution.status,'disabled');
  assert.match(npm(['run','--silent','smoke','--','openspec','inspect','missing.js','demo'],workspace,1,isolated).stderr,/deshabilitado/);
  rmSync(join(agent,'connectors.json'));
  const history = npm(['run', '--silent', 'smoke', '--', 'workflows'], workspace, 0, { HOME: home, USERPROFILE: home });
  assert.deepEqual(JSON.parse(history.stdout), []);
  assert.equal(existsSync(join(agent, 'workflows')), false);
  const marker = join(temp, 'mcp-started.txt');
  const server = join(temp, 'server.cjs');
  writeFileSync(server, "require('node:fs').writeFileSync(process.argv[2], 'started');");
  writeFileSync(join(agent, 'mcp.json'), JSON.stringify({
    fixture: { command: process.execPath, args: [server, marker], tools: ['effect'] },
  }));
  assert.equal(probe(['mcp','fixture'],1).status,'interactive-required');
  assert.equal(probe(['--optional','mcp','fixture'],0).outcome,'degraded');
  assert.equal(existsSync(marker),false,'El diagnóstico no debe iniciar MCP sin TTY');
  const denied = npm(['run', '--silent', 'smoke', '--', '--mcp', 'fixture', 'hola'], workspace, 1,
    { HOME: home, USERPROFILE: home });
  assert.match(denied.stderr, /MCP requiere una terminal interactiva/);
  assert.equal(existsSync(marker), false, 'El servidor MCP no debe iniciarse sin TTY');
  console.log(`Paquete ${manifest.name}@${manifest.version}: instalación y smoke OK (${process.platform}).`);
} finally {
  rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
