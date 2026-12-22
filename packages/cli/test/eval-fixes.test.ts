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

/** A stand-in for an agent's CLI that saves its arguments, stdin and environment, prints `output` and changes nothing. */
function fakeAgent(name: string, output: string) {
  const tools = temporary();
  writeFileSync(join(tools, name), `#!/bin/sh
for arg in "$@"; do printf '%s\\0' "$arg"; done > "${tools}/args"
cat > "${tools}/stdin"
pwd > "${tools}/cwd"
command -v plumbline > "${tools}/plumbline"
printf '%s' "$ZDOTDIR" > "${tools}/zdotdir"
echo '${output}'
`);
  chmodSync(join(tools, name), 0o755);
  const read = (file: string) => readFileSync(join(tools, file), 'utf8');
  return { env: { ...process.env, PATH: `${tools}:/usr/bin:/bin` }, args: () => read('args').split('\0').slice(0, -1), read };
}

function evaluate(args: string[], env: NodeJS.ProcessEnv) {
  const out = temporary();
  const history = join(out, 'history.jsonl');
  run(['--runs', '1', '--out', out, '--record', '--history', history, ...args], env);
  const [result] = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
  roots.push(result.dir);
  return { result, line: JSON.parse(readFileSync(history, 'utf8')), history };
}

it('runs Claude Code without the settings of the user, and records the model it used', () => {
  const fake = fakeAgent('claude', '{"type":"system","model":"claude-haiku-5-5"}');
  const { result, line, history } = evaluate(['--agent', 'claude', '--scenario', 'types'], fake.env);
  const args = fake.args();
  expect(args[args.indexOf('--model') + 1]).toBe('haiku');
  expect(args[args.indexOf('--setting-sources') + 1]).toBe('project');
  expect(args).toEqual(expect.arrayContaining(['-p', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']));
  expect(JSON.parse(args[args.indexOf('--mcp-config') + 1]!).mcpServers.plumbline.args).toContain(result.dir);
  expect(fake.read('cwd').trim()).toContain(result.dir);
  expect(fake.read('stdin')).toBe('');
  expect(result).toMatchObject({ agent: 'claude', model: 'haiku', models: ['claude-haiku-5-5'], exit: 0, verdict: 'not fixed', expected: false });
  expect(line).toMatchObject({ agent: 'claude', model: 'haiku', models: ['claude-haiku-5-5'] });
  const table = spawnSync(process.execPath, [join(repo, 'scripts', 'eval-history.mjs'), '--history', history], { encoding: 'utf8' });
  expect(table.stdout).toMatch(/claude +claude-haiku-5-5/);
});

it.each([['luna', 'gpt-6-luna'], ['terra', 'gpt-6.1-terra']])('runs Codex on %s in a sandbox, without the config of the user', (alias, model) => {
  const fake = fakeAgent('codex', '{"type":"turn.completed"}');
  const { result } = evaluate(['--agent', 'codex', '--model', alias, '--scenario', 'types'], fake.env);
  const args = fake.args();
  expect(args[0]).toBe('exec');
  expect(args[args.indexOf('-m') + 1]).toBe(model);
  expect(args[args.indexOf('-C') + 1]).toBe(result.dir);
  expect(args[args.indexOf('-s') + 1]).toBe('workspace-write');
  expect(args).toEqual(expect.arrayContaining(['--ignore-user-config', '--ephemeral', 'mcp_servers.plumbline.default_tools_approval_mode="approve"']));
  // Codex's transcript does not name its model; the one asked for is the one that ran.
  expect(result).toMatchObject({ agent: 'codex', model, models: [model], exit: 0 });
});

it('puts the plumbline under test first on the path of the agent, also in a login shell', () => {
  const fake = fakeAgent('copilot', '{}');
  evaluate(['--scenario', 'types'], fake.env);
  expect(fake.read('plumbline')).toContain('plumbline-eval-bin-');
  expect(fake.read('zdotdir')).toContain('plumbline-eval-bin-'); // no user .zprofile or .zshrc to put another one before it
});

it('refuses an agent it does not know', () => {
  const result = spawnSync(process.execPath, [script, '--agent', 'gemini'], { encoding: 'utf8' });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('Unknown agent: gemini');
});

it('accepts demoting the card helpers and inverting checkout as a fix of the split case, but not half of it', () => {
  function demote(invert: boolean) {
    const dir = copy('ts-refactor');
    renameSync(join(dir, 'src/payments/cards.ts'), join(dir, 'src/shared/cards.ts'));
    const replace = (path: string, from: string, to: string) => {
      const text = readFileSync(join(dir, path), 'utf8');
      expect(text).toContain(from);
      writeFileSync(join(dir, path), text.replace(from, to));
    };
    replace('src/payments/terminal.ts', './cards', '../shared/cards');
    replace('src/users/payment-method.ts', '../payments/cards', '../shared/cards');
    if (invert) {
      replace('src/payments/checkout.ts', "import { defaultPaymentMethod } from '../users/payment-method';\n", 'export interface CheckoutMethod { token: string; label: string }\n');
      replace('src/payments/checkout.ts', 'userId: string, amount: number)', 'userId: string, amount: number, method: CheckoutMethod | undefined)');
      replace('src/payments/checkout.ts', '  const method = defaultPaymentMethod(userId);\n', '');
      replace('src/app/accounts.ts', 'import { savePaymentMethod }', 'import { defaultPaymentMethod, savePaymentMethod }');
      replace('src/app/accounts.ts', 'checkout(userId, 25)', 'checkout(userId, 25, defaultPaymentMethod(userId))');
    }
    return dir;
  }
  const [both, half] = rescore([saved('split', 1, demote(true)), saved('split', 2, demote(false))]);
  expect(both).toMatchObject({ verdict: 'demoted + inverted', expected: true });
  expect(half).toMatchObject({ verdict: 'partly fixed', expected: false });
});

it('does not accept moving the I/O of the event case into the domain', () => {
  const dir = copy('ts-refactor');
  renameSync(join(dir, 'src/app/ward-notices.ts'), join(dir, 'src/domain/wards/ward-notices.ts'));
  renameSync(join(dir, 'src/infra/pager.ts'), join(dir, 'src/domain/wards/pager.ts'));
  for (const [path, from, to] of [['ward-notices.ts', '../infra/pager', './pager'], ['discharge.ts', '../../app/ward-notices', './ward-notices']] as const) {
    const file = join(dir, 'src/domain/wards', path);
    writeFileSync(file, readFileSync(file, 'utf8').replace(from, to));
  }
  expect(rescore([saved('event', 1, dir)])[0]).toMatchObject({ verdict: 'moved', expected: false });
});

it('judges the invert scenario by the answer key of ts-shop', () => {
  function order(source: string, checkout: string) {
    const dir = copy();
    writeProjectFiles(dir, { 'src/domain/order.ts': source });
    const file = join(dir, 'src/app/checkout.ts');
    writeFileSync(file, readFileSync(file, 'utf8').replace("{ saveOrder }", '{ audit, saveOrder }').replace('new Order(cartId);', checkout));
    return dir;
  }
  const inverted = order("import { price } from './pricing';\nexport type Audit = (message: string) => void;\nexport class Order {\n"
    + '  constructor(readonly id: string, audit: Audit) { audit(`created ${id} at ${price(1)}`); }\n}\n', 'new Order(cartId, audit);');
  const lifted = order('export class Order {\n  constructor(readonly id: string) {}\n}\n', 'new Order(cartId);\n  audit(`created ${order.id}`);');
  const [a, b, untouched] = rescore([saved('invert', 1, inverted), saved('invert', 2, lifted), saved('invert', 3, copy())]);
  expect(a).toMatchObject({ verdict: 'inverted', expected: true });
  expect(b).toMatchObject({ expected: true });
  expect(untouched).toMatchObject({ verdict: 'not fixed', expected: false });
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
