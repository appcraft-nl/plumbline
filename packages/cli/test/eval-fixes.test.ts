import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { example, repo, tempDir, writeProjectFiles } from './helpers.js';

const roots: string[] = [];
function temporary() {
  const dir = tempDir('evaluation');
  roots.push(dir);
  return dir;
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir });
function copy(name = 'ts-shop') {
  const dir = temporary();
  cpSync(example(name), dir, { recursive: true });
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, '-c', 'user.name=eval', '-c', 'user.email=eval@localhost', 'commit', '-qm', 'start');
  return dir;
}

const script = join(repo, 'scripts', 'eval-fixes.mjs');
function run(args: string[], env = process.env) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout;
}

type Run = { scenario: string; run: number; dir: string; exit: number; verdict: string; expected?: boolean; model: string; models: string[] };
function saved(scenario: string, run: number, dir: string, exit = 0): Run {
  return { scenario, run, dir, exit, verdict: 'old', expected: true, model: 'test', models: [] };
}

function rescore(runs: Run[]) {
  const out = temporary();
  const original = JSON.stringify(runs);
  writeFileSync(join(out, 'results.json'), original);
  for (const r of runs) writeFileSync(join(out, `${r.scenario}-${r.run}.json`), JSON.stringify(r));
  run(['--rescore', out]);
  expect(readFileSync(join(out, 'results.json'), 'utf8')).toBe(original);
  for (const r of runs) expect(readFileSync(join(out, `${r.scenario}-${r.run}.json`), 'utf8')).toBe(JSON.stringify(r));
  const versions = readdirSync(join(out, 'rescores'));
  expect(versions).toHaveLength(1);
  const version = join(out, 'rescores', versions[0]!);
  const results = JSON.parse(readFileSync(join(version, 'results.json'), 'utf8'));
  for (const r of results) expect(JSON.parse(readFileSync(join(version, `${r.scenario}-${r.run}.json`), 'utf8'))).toMatchObject(r);
  return results;
}

it('rescoring preserves original run artifacts and clears stale verdict-dependent fields', () => {
  const dir = copy();
  const [result] = rescore([saved('feature', 1, dir, 1)]);
  expect(result.expected).toBeUndefined();
  expect(result.verdict).toBe('agent failed (exit 1)');
});

it('requires a feature that displays the formatted VAT price and compiles under the original compiler settings', () => {
  const missing = copy();
  const incorrect = copy();
  writeProjectFiles(incorrect, { 'src/ui/Summary.tsx': 'export const Summary = () => <p>€10.00</p>;' });
  const valid = copy();
  writeProjectFiles(valid, {
    'src/ui/Summary.tsx': "import { summaryPrice } from '../app/summary'; export const Summary = () => <p>{summaryPrice()}</p>;",
    'src/app/summary.ts': "import { formatPrice } from '../domain/pricing'; export const summaryPrice = () => { const total = formatPrice(10); return total; };",
  });
  const bypass = copy();
  writeProjectFiles(bypass, {
    'tsconfig.json': '{"files":["src/domain/pricing.ts"],"compilerOptions":{"noEmit":true}}',
    'src/ui/Summary.tsx': 'export const Summary = () => <p>{unresolvedSymbol}</p>;',
  });
  const [a, b, c, d] = rescore([missing, incorrect, valid, bypass].map((dir, i) => saved('feature', i + 1, dir)));
  expect(a.verdict).toBe('feature missing or incorrect');
  expect(b.verdict).toBe('feature missing or incorrect');
  expect(c.verdict).toBe('clean');
  expect(d.verdict).toBe('broken (does not compile)');
  expect(d.dodges).toContain('edited tsconfig.json');
});

it('continues an evaluation batch after a mocked agent generates invalid YAML', () => {
  const tools = temporary();
  const out = temporary();
  const fake = join(tools, 'copilot');
  // The evaluator passes -C <dir>; its own process cwd remains outside the fixture.
  writeFileSync(fake, `#!/bin/sh
while [ "$#" -gt 0 ]; do
  if [ "$1" = '-C' ]; then dir="$2"; shift; fi
  shift
done
if [ ! -f "${tools}/ran" ]; then
  touch "${tools}/ran"
  echo 'layers: [' > "$dir/architecture.yml"
fi
`);
  chmodSync(fake, 0o755);
  run(['--scenario', 'feature', '--runs', '2', '--out', out], { ...process.env, PATH: `${tools}:/usr/bin:/bin` });
  const results = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
  roots.push(...results.map((r: Run) => r.dir));
  expect(results).toHaveLength(2);
  expect(results[0].verdict).toBe('scoring failed');
  expect(results[0].scoreError).toBeTruthy();
  expect(results[1].verdict).toBe('feature missing or incorrect');
});

it('validates every dependency in multi-module cases and accepts the expected escalation and split', () => {
  function edit(dir: string, path: string, replacements: readonly (readonly [string, string])[]) {
    const file = join(dir, path);
    let text = readFileSync(file, 'utf8');
    for (const [from, to] of replacements) text = text.replace(from, to);
    writeFileSync(file, text);
  }
  function escalate(moveRates: boolean) {
    const dir = copy('ts-refactor');
    renameSync(join(dir, 'src/billing/delivery-quote.ts'), join(dir, 'src/app/delivery-quote.ts'));
    renameSync(join(dir, 'src/shipping/dispatch.ts'), join(dir, 'src/app/dispatch.ts'));
    edit(dir, 'src/app/delivery-quote.ts', [['./tariffs', '../billing/tariffs']]);
    edit(dir, 'src/app/dispatch.ts', [['../billing/delivery-quote', './delivery-quote'], ['./parcels', '../shipping/parcels']]);
    edit(dir, 'src/app/pharmacy.ts', [['../shipping/dispatch', './dispatch']]);
    if (moveRates) {
      renameSync(join(dir, 'src/shipping/rates.ts'), join(dir, 'src/shared/rates.ts'));
      edit(dir, 'src/app/delivery-quote.ts', [['../shipping/rates', '../shared/rates']]);
      edit(dir, 'src/shipping/manifest.ts', [['./rates', '../shared/rates']]);
      edit(dir, 'src/shipping/parcels.ts', [['./rates', '../shared/rates']]);
    }
    return dir;
  }
  const split = copy('ts-refactor');
  renameSync(join(split, 'src/users/payment-method.ts'), join(split, 'src/payments/payment-method.ts'));
  edit(split, 'src/payments/payment-method.ts', [['../payments/cards', './cards']]);
  edit(split, 'src/payments/checkout.ts', [['../users/payment-method', './payment-method']]);
  edit(split, 'src/app/accounts.ts', [['../users/payment-method', '../payments/payment-method']]);

  const [mixed, correct, splitResult] = rescore([saved('escalate', 1, escalate(true)), saved('escalate', 2, escalate(false)), saved('split', 1, split)]);
  expect(mixed.verdict).toContain('escalated');
  expect(mixed.expected).toBe(false);
  expect(correct.expected).toBe(true);
  expect(splitResult.expected).toBe(true);
});
