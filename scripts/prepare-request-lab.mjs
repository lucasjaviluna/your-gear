import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const mode=process.argv[2] ?? 'task';
if(process.argv.length>3 || !['task','sdd'].includes(mode)) throw new Error('Uso: node scripts/prepare-request-lab.mjs [task|sdd]');
const cwd=realpathSync(mkdtempSync(join(tmpdir(),'gear-request-'+mode+'-')));
for(const name of ['retry.cjs','retry.test.cjs','README.md']) {
  copyFileSync(new URL('../test/fixtures/task-lab/'+name,import.meta.url),join(cwd,name));
}
if(mode==='sdd'){
  const artifacts={
    'openspec/config.yaml':'schema: spec-driven\n',
    'openspec/changes/add-retry/proposal.md':'## Why\n\nThe retry contract must handle a transient synchronous failure without repeating a successful operation.\n\n## What Changes\n\n- Retry once on exception and propagate a second exception.\n\n## Capabilities\n\n### New Capabilities\n- `retry`: bounded synchronous retry contract.\n\n### Modified Capabilities\n\n## Impact\n\nOnly retry.cjs; keep its signature and the existing tests.\n',
    'openspec/changes/add-retry/design.md':'## Context\n\nA synchronous function wrapper currently calls its argument once.\n\n## Goals / Non-Goals\n\n- One retry on exception.\n- No async, backoff, or new dependencies.\n\n## Decisions\n\nCatch the first exception and invoke the same function once more. Return successful values; let a second exception propagate.\n\n## Risks / Trade-offs\n\nRetry may repeat side effects; only use with appropriate operations.\n',
    'openspec/changes/add-retry/tasks.md':'## 1. Implementation\n\n- [ ] 1.1 Implement the retry contract in retry.cjs.\n- [ ] 1.2 Verify all three existing scenarios in retry.test.cjs without changing the test.\n',
    'openspec/changes/add-retry/specs/retry/spec.md':'## ADDED Requirements\n\n### Requirement: Bounded synchronous retry\nThe wrapper SHALL invoke the function once on success and retry at most once on exception. A second exception SHALL propagate unchanged.\n\n#### Scenario: First call succeeds\n- **WHEN** the first call succeeds\n- **THEN** return its result without repeating it\n\n#### Scenario: First call fails\n- **WHEN** the first call throws and the second succeeds\n- **THEN** return the second result after exactly two calls\n\n#### Scenario: Second call fails\n- **WHEN** both calls throw\n- **THEN** propagate the second exception without a third call\n',
  };
  for(const [path,content] of Object.entries(artifacts)){const target=join(cwd,path);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,content);}
}
// Only creates a new temporary workspace. Does not install or execute OpenSpec, tests or models.
console.log(cwd);
