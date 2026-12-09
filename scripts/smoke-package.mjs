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
  // Installation can fetch platform-specific dependencies. Keep all other smoke calls bounded as before.
  const timeout = args[0] === 'install' ? 360000 : 180000;
  const result = spawnSync(process.execPath, [npmCli, ...args], {
    cwd, encoding: 'utf8', timeout, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: '1', YOUR_GEAR_TELEMETRY_STORAGE:'0', ...extraEnv },
  });
  if (result.error) {
    throw new Error(`npm ${args[0]}: ${result.error.code ?? 'spawn error'} (timeout ${timeout} ms)`, { cause: result.error });
  }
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
  for (const required of ['package.json', 'README.md', 'CHANGELOG.md', 'NOTICE.md', 'dist/cli.js', 'dist/application.js', 'dist/application-ports.js', 'dist/tui/session.js', 'dist/tui/layout.js', 'dist/tui/terminal.js', 'dist/tui/views.js', 'dist/tui/settings-center.js', 'dist/presentation.js', 'dist/direct-request.js', 'dist/request.js', 'dist/request-lifecycle.js', 'dist/telemetry/events.js', 'dist/telemetry/model-identity.js', 'dist/telemetry/model-metrics.js', 'dist/telemetry/workflow-observation.js', 'dist/telemetry/workflow-metrics.js', 'dist/telemetry/trace.js', 'dist/telemetry/inspect-file.js', 'dist/telemetry/storage.js', 'dist/telemetry/export.js', 'dist/telemetry/commands.js', 'dist/reliability/failure.js', 'dist/reliability/deadline.js', 'dist/reliability/operation-budget.js', 'dist/reliability/retry.js', 'dist/reliability/usage.js', 'dist/reliability/workspace-lock.js', 'dist/reliability/reconciliation.js', 'dist/connectors/policy.js', 'dist/connectors/mcp-config.js', 'dist/connectors/registry.js', 'dist/connectors/capabilities.js', 'dist/connectors/lifecycle.js', 'dist/connectors/probe.js', 'dist/auto-request.js', 'dist/config.js', 'dist/configuration/runtime-settings.js', 'dist/configuration/service.js', 'dist/configuration/file.js', 'dist/configuration/catalog.js', 'dist/components/catalog.js', 'dist/components/lifecycle.js', 'dist/components/install.js', 'dist/components/storage-native.js', 'dist/components/storage-contract.js', 'dist/components/storage-path.js', 'dist/components/memory-registration.js', 'dist/components/maintenance.js', 'dist/components/release-download.js', 'dist/components/release-verifier.js', 'dist/components/release-archive.js', 'dist/configuration/authentication.js', 'dist/configuration/credential-store.js', 'dist/configuration/windows-credential-script.js', 'dist/developer/preferences.js', 'dist/developer/portable-preferences.js', 'docs/pre-production.md', 'docs/configuration-acceptance.md', 'dist/developer/doctor.js', 'dist/developer/onboarding.js', 'dist/tui/wizard.js', 'dist/tui/wizard-menu.js', 'dist/tui/conversation.js', 'dist/tui/palette.js', 'dist/tui/session-metrics.js', 'docs/ux-pilot.md', 'dist/developer/commands.js', 'docs/milestones/milestone-9.md', 'dist/openspec-inspect.js', 'dist/openspec-review.js', 'dist/openspec-plan.js', 'dist/assessment.js', 'dist/assessment-agent.js', 'dist/planner-agent.js', 'dist/plan.js', 'dist/tool-free-agent.js', 'dist/context-engine.js', 'dist/context-budget.js', 'dist/rag/config.js', 'dist/rag/provider.js', 'dist/rag/dev-http.js', 'dist/rag/context.js', 'dist/task-orchestrator.js', 'dist/executor-agent.js', 'dist/verification-evidence.js', 'dist/verification.js', 'dist/verifier-agent.js', 'dist/workflow-journal.js', 'dist/workflow-recovery.js', 'dist/memory/provider.js', 'dist/memory/config.js', 'dist/memory/ytk.js', 'dist/memory/commands.js', 'dist/memory/checkpoint.js', 'dist/memory/recall.js', 'dist/memory/capture.js', 'dist/memory/recall-quality.js', 'dist/context-evaluation.js', 'dist/memory/workflow-memory.js', 'docs/references.md']) {
    assert.ok(files.has(required), `Falta en el tarball: ${required}`);
  }
  for (const file of files) {
    assert.ok(file === 'package.json' || file === 'README.md' || file === 'CHANGELOG.md' || file === 'NOTICE.md' || file.startsWith('dist/') || file.startsWith('docs/'),
      `Entrada inesperada: ${file}`);
  }
  const tarball = resolve(temp, packed[0].filename);
  const workspace = join(temp, 'workspace with spaces');
  mkdirSync(workspace);
  writeFileSync(join(workspace, 'package.json'), JSON.stringify({
    name: 'your-gear-smoke', private: true, scripts: { smoke: 'your-gear' },
  }));
  // npm ci has already populated the cache in CI. Prefer cached metadata/tarballs,
  // but allow a real registry fetch when needed; never substitute a linked checkout.
  console.log('Instalando paquete en workspace temporal (prefer-offline, timeout 360s)...');
  npm(['install', '--prefer-offline', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock', tarball], workspace);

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
  const tuiPreview=npm(['run','--silent','smoke','--','tui','--preview'],workspace,0,{YOUR_GEAR_TIMEOUT_MS:'invalid',YOUR_GEAR_TUI_TITLE:'GEAR TEST',YOUR_GEAR_TELEMETRY:'1',YOUR_GEAR_TELEMETRY_STORAGE:'1'});
  assert.match(tuiPreview.stdout,/GEAR TEST/);
  assert.match(tuiPreview.stdout,/INSPECTOR/);
  assert.doesNotMatch(tuiPreview.stdout,/\x1b/);
  assert.doesNotMatch(tuiPreview.stderr,/Your Gear telemetry:/);
  const conversationPreview=npm(['run','--silent','smoke','--','tui','--conversation','--preview'],workspace,0,{YOUR_GEAR_TIMEOUT_MS:'invalid',YOUR_GEAR_TELEMETRY:'1',YOUR_GEAR_TELEMETRY_STORAGE:'1'});
  assert.match(conversationPreview.stdout,/Conversación experimental/);
  assert.match(conversationPreview.stdout,/Ctrl\+K comandos/);
  assert.doesNotMatch(conversationPreview.stdout,/INSPECTOR|\x1b/);
  assert.doesNotMatch(conversationPreview.stderr,/Your Gear telemetry:/);
  assert.match(invoke(['tui'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['tui','--run-task'],1).stderr,/Uso: your-gear tui/);
  const invalidDeadline = npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{YOUR_GEAR_TIMEOUT_MS:'invalid'});
  assert.match(invalidDeadline.stderr, /YOUR_GEAR_TIMEOUT_MS/);
  const observed = npm(['run','--silent','smoke','--','--analyze-only','PRIVATE_TELEMETRY_PROMPT'],workspace,1,{YOUR_GEAR_TIMEOUT_MS:'invalid',YOUR_GEAR_TELEMETRY:'1'});
  const prefix='Your Gear telemetry: ';
  const events=observed.stderr.split(/\r?\n/).filter(line=>line.startsWith(prefix)).map(line=>JSON.parse(line.slice(prefix.length)));
  assert.deepEqual(events.map(e=>e.kind),['invocation-start','invocation-end']);
  assert.equal(events[0].runId,events[1].runId);
  assert.equal(events[1].failureCode,'invalid-configuration');
  assert.equal(events[1].exitCode,1);
  assert.doesNotMatch(JSON.stringify(events),/PRIVATE_TELEMETRY_PROMPT/);
  const tracePath=join(temp,'telemetry trace.jsonl');
  writeFileSync(tracePath,events.map(e=>JSON.stringify(e)).join('\n'));
  const traceRead=npm(['run','--silent','smoke','--','telemetry','inspect',tracePath],workspace,0,{YOUR_GEAR_TELEMETRY:'1',YOUR_GEAR_TIMEOUT_MS:'invalid'});
  assert.equal(JSON.parse(traceRead.stdout).totals.complete,1);
  assert.equal(JSON.parse(traceRead.stdout).schema,3);
  assert.equal(JSON.parse(traceRead.stdout).workflowMetrics.coveredRuns,1);
  assert.equal(JSON.parse(traceRead.stdout).modelMetrics.total.attempts,0);
  assert.equal(events[0].schema,3);
  assert.doesNotMatch(traceRead.stderr,/Your Gear telemetry:/);
  writeFileSync(tracePath,JSON.stringify(events[0]));
  assert.equal(JSON.parse(invoke(['telemetry','inspect',tracePath],2).stdout).totals.incomplete,1);
  writeFileSync(tracePath,'{"PRIVATE_INVALID_EVENT":true}');
  assert.doesNotMatch(invoke(['telemetry','inspect',tracePath],1).stderr,/PRIVATE_INVALID_EVENT/);
  const off=npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{YOUR_GEAR_TIMEOUT_MS:'invalid',YOUR_GEAR_TELEMETRY:'0'});
  assert.doesNotMatch(off.stderr,/Your Gear telemetry:/);
  assert.match(invalidDeadline.stderr, /"code":"invalid-configuration"/);
  const invalidBudget = npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{YOUR_GEAR_MAX_MODEL_ATTEMPTS:'0'});
  assert.match(invalidBudget.stderr,/YOUR_GEAR_MAX_MODEL_ATTEMPTS/);
  assert.match(invalidBudget.stderr,/"code":"invalid-configuration"/);
  const invalidOperationTimeout = npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{YOUR_GEAR_OPERATION_TIMEOUT_MS:'invalid'});
  assert.match(invalidOperationTimeout.stderr,/YOUR_GEAR_OPERATION_TIMEOUT_MS/);
  const invalidRetry = npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{YOUR_GEAR_MAX_RETRIES:'6'});
  assert.match(invalidRetry.stderr,/YOUR_GEAR_MAX_RETRIES/);
  assert.match(invalidRetry.stderr,/"code":"invalid-configuration"/);
  const invalidConsumption = npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{YOUR_GEAR_MAX_REPORTED_TOKENS:'0'});
  assert.match(invalidConsumption.stderr,/YOUR_GEAR_MAX_REPORTED_TOKENS/);
  assert.equal(npm(['run','--silent','smoke','--','--version'],workspace,0,{YOUR_GEAR_MAX_RETRIES:'6'}).stdout.trim(),manifest.version);
  assert.equal(npm(['run','--silent','smoke','--','--version'],workspace,0,{YOUR_GEAR_MAX_MODEL_ATTEMPTS:'0'}).stdout.trim(),manifest.version);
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
  assert.match(invoke(['--plan', '--recall', 'retry policy', 'hola'], 1).stderr, /terminal interactiva/);
  assert.match(invoke(['--plan','--context-budget','1000','--context-only','--bootstrap','hola'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['--plan','--rag-dev','retry','hola'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['memory','capture','decision','title','content'],1).stderr,/terminal interactiva/);
  assert.match(invoke(['--invalid-option'], 1).stderr, /Opción desconocida/);
  // Invoke the installed CLI without a TTY, with a registered local server
  // that would create a marker immediately if it ever started.
  const home = join(temp, 'isolated-home');
  const agent = join(home, '.your-gear');
  mkdirSync(agent, { recursive: true });
  const memoryStatus = npm(['run','--silent','smoke','--','memory','status'], workspace, 0, { HOME: home, USERPROFILE: home });
  assert.deepEqual(JSON.parse(memoryStatus.stdout), { status: 'disabled' });
  const isolated = { HOME: home, USERPROFILE: home };
  // DX commands must remain available even with bad project settings and budgets.
  const dx=(args,status=0,extra={})=>npm(['run','--silent','smoke','--',...args],workspace,status,{...isolated,YOUR_GEAR_AUTH_MODE:'pi-subscription',YOUR_GEAR_PROVIDER:'openai',YOUR_GEAR_TELEMETRY:'0',...extra});
  assert.equal(JSON.parse(dx(['setup','--preview']).stdout).status,'preview');
  const schema=JSON.parse(dx(['config','schema'],0,{YOUR_GEAR_API_KEY:'PRIVATE_SCHEMA_KEY'}).stdout);
  assert.equal(schema.scope,'configuration-schema');
  assert.ok(schema.entries.some(e=>e.id==='registry.memory'));
  assert.doesNotMatch(JSON.stringify(schema),/PRIVATE_SCHEMA_KEY/);
  assert.equal(existsSync(join(agent,'config.json')),false);
  const brokenDoctor=JSON.parse(dx(['doctor','--json'],1,{YOUR_GEAR_TIMEOUT_MS:'invalid',YOUR_GEAR_TELEMETRY:'1',YOUR_GEAR_TELEMETRY_STORAGE:'1'}).stdout);
  assert.equal(brokenDoctor.checks.find(c=>c.id==='settings').status,'error');
  assert.equal(brokenDoctor.checks.find(c=>c.id==='limits').status,'error');
  assert.equal(existsSync(join(agent,'telemetry')),false);
  assert.equal(brokenDoctor.onboarding,'new');
  assert.match(dx(['setup'],1).stderr,/terminal interactiva/);
  assert.match(dx(['setup','--automatic'],1).stderr,/terminal interactiva/);
  assert.match(dx(['setup','--model','fixture'],1).stderr,/terminal interactiva/);
  assert.match(dx(['config','model','default','fixture'],1).stderr,/terminal interactiva/);
  assert.match(dx(['config','role-provider','planner','openai'],1).stderr,/terminal interactiva/);
  assert.match(dx(['config','provider','--inherit'],1).stderr,/terminal interactiva/);
  const inactiveApiCatalog=JSON.parse(dx(['doctor','--json','--api-catalog'],1,{YOUR_GEAR_TIMEOUT_MS:'invalid'}).stdout);
  assert.equal(inactiveApiCatalog.checks.find(c=>c.id==='catalog').status,'not-checked');
  assert.match(dx(['config','auth','api-key'],1).stderr,/terminal interactiva/);
  assert.match(dx(['config','credential','set'],1).stderr,/terminal interactiva/);
  assert.match(dx(['config','credential','check'],1).stderr,/terminal interactiva/);
  assert.equal(existsSync(join(agent,'authentication.json')),false);
  assert.match(dx(['config','connector','rag','on'],1).stderr,/terminal interactiva/);
  assert.equal(existsSync(join(agent,'config.json')),false);
  assert.equal(existsSync(join(agent,'connectors.json')),false);
  const projectConfig=join(workspace,'.your-gear','config.json');
  const originalProjectConfig=readFileSync(projectConfig,'utf8');
  try {
    writeFileSync(projectConfig,JSON.stringify({model:'project-fixture'}));
    const doctor=JSON.parse(dx(['doctor','--json']).stdout);
    assert.equal(doctor.summary.errors,0);
    const config=JSON.parse(dx(['config','show']).stdout);
    assert.equal(config.settings.roles[0].model,'project-fixture');
    assert.equal(config.settings.roles[0].modelSource,'project');
    assert.match(dx(['doctor']).stdout,/Resumen:/);
  } finally {writeFileSync(projectConfig,originalProjectConfig);}
  // Saved API mode is consumed by the real executable before model selection.
  const authPreference=join(agent,'authentication.json');
  try {
    writeFileSync(authPreference,JSON.stringify({schema:1,mode:'api-key',provider:'anthropic'}));
    writeFileSync(projectConfig,JSON.stringify({provider:'openai'}));
    const savedAuth=JSON.parse(dx(['doctor','--json'],1,{YOUR_GEAR_AUTH_MODE:undefined,YOUR_GEAR_API_KEY:'PRIVATE_AUTH_SMOKE'}).stdout);
    assert.equal(savedAuth.settings.authentication.mode,'api-key');
    assert.equal(savedAuth.settings.authentication.boundProvider,'anthropic');
    assert.doesNotMatch(JSON.stringify(savedAuth),/PRIVATE_AUTH_SMOKE/);
    assert.match(dx(['hola'],1,{YOUR_GEAR_AUTH_MODE:undefined,YOUR_GEAR_API_KEY:'PRIVATE_AUTH_SMOKE'}).stderr,/proveedor API autorizado/);
  } finally {rmSync(authPreference,{force:true});writeFileSync(projectConfig,originalProjectConfig);}
  // Exercise persisted settings through the installed executable. The project
  // config is intentionally invalid, so no credentials or inference are needed.
  const runtimeFile=join(agent,'runtime.json');
  try {
    writeFileSync(runtimeFile,JSON.stringify({schema:1,values:{maxModelAttempts:3,telemetry:true}}));
    const persisted=npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{...isolated,YOUR_GEAR_MAX_MODEL_ATTEMPTS:undefined,YOUR_GEAR_TELEMETRY:undefined});
    assert.match(persisted.stderr,/JSON inválida/);
    assert.match(persisted.stderr,/"maxAttempts":3/);
    assert.match(persisted.stderr,/Your Gear telemetry:/);
    const override=npm(['run','--silent','smoke','--','--analyze-only','hola'],workspace,1,{...isolated,YOUR_GEAR_MAX_MODEL_ATTEMPTS:'2',YOUR_GEAR_TELEMETRY:'0'});
    assert.match(override.stderr,/"maxAttempts":2/);
    assert.doesNotMatch(override.stderr,/Your Gear telemetry:/);
    assert.match(dx(['config','runtime','maxModelAttempts','4'],1).stderr,/terminal interactiva/);
    assert.equal(JSON.parse(readFileSync(runtimeFile,'utf8')).values.maxModelAttempts,3);
    writeFileSync(runtimeFile,'{"schema":1,"values":{"apiKey":"PRIVATE_RUNTIME_SECRET"}}');
    assert.equal(dx(['--version']).stdout.trim(),manifest.version);
    const invalidRuntime=dx(['doctor','--json'],1);
    assert.equal(JSON.parse(invalidRuntime.stdout).checks.find(c=>c.id==='runtime-settings').status,'error');
    assert.doesNotMatch(invalidRuntime.stdout+invalidRuntime.stderr,/PRIVATE_RUNTIME_SECRET/);
  } finally {rmSync(runtimeFile,{force:true});}
  const telemetryHome=join(agent,'telemetry');
  const localTelemetry=(args,status=0,extra={})=>npm(['run','--silent','smoke','--',...args],workspace,status,{...isolated,...extra});
  assert.equal(JSON.parse(localTelemetry(['telemetry','list']).stdout).files.length,0);
  assert.equal(existsSync(telemetryHome),false);
  localTelemetry(['--analyze-only','PRIVATE_STORAGE_PROMPT'],1,{YOUR_GEAR_TIMEOUT_MS:'invalid',YOUR_GEAR_TELEMETRY:'0',YOUR_GEAR_TELEMETRY_STORAGE:'1'});
  assert.equal(existsSync(telemetryHome),false);
  localTelemetry(['--analyze-only','PRIVATE_STORAGE_PROMPT'],1,{YOUR_GEAR_TIMEOUT_MS:'invalid',YOUR_GEAR_TELEMETRY:'1',YOUR_GEAR_TELEMETRY_STORAGE:'1',YOUR_GEAR_TELEMETRY_MAX_RUNS:'64',YOUR_GEAR_TELEMETRY_RETENTION_DAYS:'30'});
  const stored=JSON.parse(localTelemetry(['telemetry','report'],0,{YOUR_GEAR_TELEMETRY:'1',YOUR_GEAR_TELEMETRY_STORAGE:'1',YOUR_GEAR_TIMEOUT_MS:'invalid'}).stdout);
  assert.equal(stored.files.length,1);
  assert.equal(stored.files[0].state,'finalized');
  assert.equal(stored.report.totals.complete,1);
  assert.equal(stored.report.traces[0].failureCode,'invalid-configuration');
  assert.doesNotMatch(JSON.stringify(stored),/PRIVATE_STORAGE_PROMPT/);
  assert.equal(JSON.parse(localTelemetry(['telemetry','show',stored.files[0].runId]).stdout).report.runs,1);
  assert.equal(JSON.parse(localTelemetry(['telemetry','export','json']).stdout).runs,1);
  assert.equal(JSON.parse(localTelemetry(['telemetry','export','otlp']).stdout).resourceMetrics.length,1);
  assert.match(localTelemetry(['telemetry','export','otlp','--endpoint','http://127.0.0.1:4318/v1/metrics'],1).stderr,/terminal interactiva/);
  assert.equal(JSON.parse(localTelemetry(['telemetry','prune','--days','1']).stdout).removed,0);
  assert.equal(JSON.parse(localTelemetry(['telemetry','list']).stdout).files.length,1);
  const lockStatus = JSON.parse(npm(['run','--silent','smoke','--','workspace','status'],workspace,0,isolated).stdout);
  assert.equal(lockStatus.status,'free');
  assert.equal(existsSync(join(agent,'workspace-locks')),false,'El diagnóstico no debe crear locks');
  assert.match(npm(['run','--silent','smoke','--','workflow','reconcile','invalid'],workspace,1,isolated).stderr,/ID de workflow inválido/);
  const inventory = () => JSON.parse(npm(['run','--silent','smoke','--','connectors','list'],workspace,0,isolated).stdout);
  assert.equal(inventory().memory.status,'not-configured');
  assert.equal(inventory().sdd.status,'selection-required');
  assert.equal(inventory().rag.status,'disabled');
  const check = (args, status) => JSON.parse(npm(['run','--silent','smoke','--','connectors','check',...args],workspace,status,isolated).stdout);
  assert.equal(check(['memory'],1).outcome,'blocked');
  assert.equal(check(['--optional','memory'],0).outcome,'degraded');
  const probe = (args,status) => JSON.parse(npm(['run','--silent','smoke','--','connectors','probe',...args],workspace,status,isolated).stdout);
  assert.equal(check(['--optional','rag'],0).status,'disabled');
  assert.equal(probe(['--optional','rag'],0).status,'not-eligible');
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
