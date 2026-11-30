import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isRoute, validateCases, summarize } from './classifier-evaluation.ts';

const cases = validateCases(JSON.parse(readFileSync(new URL('../test/fixtures/classifier-eval.json', import.meta.url), 'utf8')));
const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const outcomes = [];
console.log('Evaluación con modelo real: consume uso del proveedor configurado.');
console.log('Casos: ' + cases.length);
for (const { id, request, expected } of cases) {
  const result = spawnSync(process.execPath, [cli, '--analyze-only', request], {
    encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024,
  });
  let actual;
  try {
    if (result.error || result.status !== 0) throw new Error('classification failed');
    actual = JSON.parse(result.stdout).recommendedRoute;
    if (!isRoute(actual)) throw new Error('invalid route');
  } catch {
    outcomes.push({ expected, actual: null });
    console.log(`${id}: ERROR (esperado ${expected})`);
    continue;
  }
  outcomes.push({ expected, actual });
  console.log(`${id}: ${actual === expected ? 'OK' : 'REVISAR'} (esperado ${expected}, obtenido ${actual})`);
}
const summary = summarize(outcomes);
console.log(JSON.stringify(summary, null, 2));
if (summary.correct !== summary.total) process.exitCode = 1;
