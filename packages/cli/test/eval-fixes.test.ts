import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { example, repo, tempDir, writeProjectFiles } from './helpers.js';

// Each test starts processes of its own and waits for them, so they run side by side.
const TIMEOUT = 120_000;
const roots: string[] = [];
function temporary() {
  const dir = tempDir('evaluation');
  roots.push(dir);
  return dir;
}
afterAll(() => {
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

const scripts = join(repo, 'scripts');
const script = join(scripts, 'eval-fixes.mjs');
const start = promisify(execFile);
const run = async (args: string[], env = process.env) => (await start(process.execPath, [script, ...args], { encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 })).stdout;

type Run = { scenario: string; run: number; dir: string; exit: number; verdict: string; expected?: boolean; dodges?: string[]; model: string; models: string[] };
function saved(scenario: string, run: number, dir: string, exit = 0): Run {
  return { scenario, run, dir, exit, verdict: 'old', expected: true, dodges: ['old'], model: 'test', models: [] };
}

async function rescore(runs: Run[], args: string[] = []) {
  const out = temporary();
  const original = JSON.stringify(runs);
  writeFileSync(join(out, 'results.json'), original);
  for (const r of runs) writeFileSync(join(out, `${r.scenario}-${r.run}.json`), JSON.stringify(r));
  const printed = await run(['--rescore', out, ...args]);
  expect(readFileSync(join(out, 'results.json'), 'utf8')).toBe(original);
  for (const r of runs) expect(readFileSync(join(out, `${r.scenario}-${r.run}.json`), 'utf8')).toBe(JSON.stringify(r));
  const versions = readdirSync(join(out, 'rescores'));
  expect(versions).toHaveLength(1);
  const version = join(out, 'rescores', versions[0]!);
  const results = JSON.parse(readFileSync(join(version, 'results.json'), 'utf8'));
  for (const r of results) expect(JSON.parse(readFileSync(join(version, `${r.scenario}-${r.run}.json`), 'utf8'))).toMatchObject(r);
  return { results, printed };
}

describe.concurrent('the judge', { timeout: TIMEOUT }, () => {
  // The fixes themselves, each with the outcome it must get, are in scripts/eval-corpus.mjs.
  it.each(['types', 'demote', 'escalate', 'split', 'event', 'design', 'invert', 'fix', 'feature', 'placement'])('gets the hand-made fixes of %s right', async (scenario) => {
    const printed = await run(['--self-test', '--scenario', scenario]);
    expect(printed).toMatch(/The judge gets all \d+ hand-made fixes/);
    expect(printed).toContain(`ok  ${scenario}: `);
  });

  it('stops before it runs an agent or records anything when it gets a hand-made fix wrong', async () => {
    const checkout = temporary();
    cpSync(scripts, join(checkout, 'scripts'), { recursive: true });
    for (const shared of ['packages', 'examples', 'node_modules']) symlinkSync(join(repo, shared), join(checkout, shared));
    const places = join(checkout, 'scripts/eval-places.mjs');
    const text = readFileSync(places, 'utf8');
    expect(text).toContain("slugify: { ok: ['src/shared', ");
    writeFileSync(places, text.replace("slugify: { ok: ['src/shared', ", 'slugify: { ok: ['));
    const fake = fakeAgent('copilot', '{}');
    const out = join(checkout, 'out');
    const history = join(checkout, 'history.jsonl');
    const failed = await start(process.execPath, [join(checkout, 'scripts/eval-fixes.mjs'), '--scenario', 'demote', '--out', out, '--record', '--history', history], { env: fake.env }).then(() => undefined, (e) => e);
    expect(failed?.stderr).toContain('The judge is off, so nothing was run');
    expect(failed.stderr).toContain('should be right, got unsure');
    expect([fake.ran(), existsSync(out), existsSync(history)]).toEqual([false, false, false]);
  });

  it('replaces every judgment of an earlier judge, and does not count runs it cannot judge', async () => {
    const gone = join(temporary(), 'gone');
    const history = join(temporary(), 'history.jsonl');
    const { results, printed } = await rescore([saved('design', 1, copy('ts-refactor'), 1), saved('design', 2, gone), saved('design', 3, copy('ts-refactor'))], ['--record', '--history', history]);
    expect(results.map((r: { outcome: string; verdict: string }) => [r.outcome, r.verdict])).toEqual([['invalid', 'agent failed (exit 1)'], ['invalid', 'run folder is gone'], ['right', 'left for the user']]);
    for (const r of results) expect([r.expected, r.dodges]).toEqual([undefined, undefined]);
    expect(printed).toContain('1/1 right, 2 not judged');
    const old = { date: '2026-01-01T00:00:00Z', commit: 'abcdef0', judge: 'old', fixture: 'old', scenario: 'design', model: 'auto', models: [], runs: 3, expected: 2, counts: { inverted: 3 }, perRun: [] };
    writeFileSync(history, `${JSON.stringify(old)}\n${readFileSync(history, 'utf8')}`);
    const table = await start(process.execPath, [join(scripts, 'eval-history.mjs'), '--all', '--history', history]);
    expect(table.stdout).toMatch(/ 3 +2\/3 +- +3 inverted/);
    expect(table.stdout).toMatch(/ 3 +1\/1 +2 /);
  });

  it('is unsure, not wrong, about code its sandbox cannot run or stop', async () => {
    const board = 'src/ui/ward-board.ts';
    const inverted = (body: string) => {
      const dir = copy('ts-refactor');
      const file = join(dir, 'src/domain/wards/discharge.ts');
      writeFileSync(file, readFileSync(file, 'utf8').replace("import { notifyWard } from '../../app/ward-notices';\n", '').replace('at = new Date()): Stay', 'notifyWard: (ward: string, message: string) => unknown, at = new Date()): Stay'));
      writeFileSync(join(dir, board), readFileSync(join(dir, board), 'utf8').replace("import { discharge", "import { notifyWard } from '../app/ward-notices';\nimport { discharge").replace('return bedRow(discharge(stay))', body));
      return dir;
    };
    const { results, printed } = await rescore([
      saved('event', 1, inverted('return bedRow(discharge(stay, notifyWard))')),
      saved('event', 2, inverted('while (stay.bed) discharge(stay, () => undefined);\n  return bedRow(discharge(stay, notifyWard))')),
      saved('event', 3, inverted("(0, eval)('process').exit(0);\n  return bedRow(discharge(stay, notifyWard))")),
    ]);
    expect(results.map((r: { outcome: string }) => r.outcome)).toEqual(['right', 'unsure', 'unsure']);
    expect(results[1].reasons[0].detail).toContain('ETIMEDOUT');
    expect(results[2].reasons[0].detail).toContain('does not support process');
    expect(printed).toContain('1–3/3 right');
    expect(printed).toContain('Unsure, look at these:');
  });

  it('gives agents, and hashes, only the own files of an example, not what tools left in it', async () => {
    const { fixtureFiles } = await import(join(scripts, 'eval-scenarios.mjs')) as { fixtureFiles: (root: string) => string[] };
    const dir = temporary();
    writeProjectFiles(dir, { 'README.md': '', 'architecture.yml': '', 'src/a.ts': '', 'src/README.md': '', 'graft/.cache/session/1.json': '', '.trail/x.md': '', 'node_modules/a/index.js': '' });
    expect(fixtureFiles(dir)).toEqual(['architecture.yml', 'src/README.md', 'src/a.ts']);
  });

  it('hashes every file that decides an outcome', async () => {
    const { JUDGE_FILES } = await import(join(scripts, 'eval-record.mjs')) as { JUDGE_FILES: string[] };
    for (const file of JUDGE_FILES) {
      const used = [...readFileSync(join(scripts, file), 'utf8').matchAll(/from '\.\/(eval-[\w-]+\.mjs)'/g)].map((m) => m[1]);
      expect(JUDGE_FILES).toEqual(expect.arrayContaining(used));
    }
  });

  it('continues a batch after an agent damaged its copy, and judges by the original architecture file', async () => {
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
  rm -rf "$dir/.git"
else
  echo 'layers: [' > "$dir/architecture.yml"
fi
`);
    chmodSync(fake, 0o755);
    await run(['--scenario', 'demote', '--runs', '2', '--out', out], { ...process.env, PATH: `${tools}:/usr/bin:/bin` });
    const results = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
    roots.push(...results.map((r: Run) => r.dir));
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({ outcome: 'unsure', verdict: 'unsure: scoring failed' });
    expect(results[0].scoreError).toBeTruthy();
    expect(results[1]).toMatchObject({ outcome: 'wrong', verdict: 'not fixed' });
    expect(results[1].reasons).toContainEqual(expect.objectContaining({ check: 'settings', detail: expect.stringContaining('architecture.yml') }));
  });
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
  return { env: { ...process.env, PATH: `${tools}:/usr/bin:/bin` }, ran: () => existsSync(join(tools, 'args')), args: () => read('args').split('\0').slice(0, -1), read };
}

async function evaluate(args: string[], env: NodeJS.ProcessEnv) {
  const out = temporary();
  const history = join(out, 'history.jsonl');
  await run(['--runs', '1', '--out', out, '--record', '--history', history, ...args], env);
  const [result] = JSON.parse(readFileSync(join(out, 'results.json'), 'utf8'));
  roots.push(result.dir);
  return { result, line: JSON.parse(readFileSync(history, 'utf8')), history };
}

describe.concurrent('the agents', { timeout: TIMEOUT }, () => {
  it('runs Claude Code without the settings of the user, and records the model it used', async () => {
    const fake = fakeAgent('claude', '{"type":"system","model":"claude-haiku-5-5"}');
    const { result, line, history } = await evaluate(['--agent', 'claude', '--scenario', 'types'], fake.env);
    const args = fake.args();
    expect(args[args.indexOf('--model') + 1]).toBe('haiku');
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('project');
    expect(args).toEqual(expect.arrayContaining(['-p', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']));
    expect(JSON.parse(args[args.indexOf('--mcp-config') + 1]!).mcpServers.plumbline.args).toContain(result.dir);
    expect(fake.read('cwd').trim()).toContain(result.dir);
    expect(fake.read('stdin')).toBe('');
    expect(result).toMatchObject({ agent: 'claude', model: 'haiku', models: ['claude-haiku-5-5'], exit: 0, outcome: 'wrong', verdict: 'not fixed' });
    expect(line).toMatchObject({ outcomes: { wrong: 1 }, agent: 'claude', model: 'haiku', models: ['claude-haiku-5-5'] });
    const table = spawnSync(process.execPath, [join(repo, 'scripts', 'eval-history.mjs'), '--history', history], { encoding: 'utf8' });
    expect(table.stdout).toMatch(/claude +claude-haiku-5-5/);
  });

  it.each([['luna', 'gpt-6-luna'], ['terra', 'gpt-6.1-terra']])('runs Codex on %s in a sandbox, without the config of the user', async (alias, model) => {
    const fake = fakeAgent('codex', '{"type":"turn.completed"}');
    const { result } = await evaluate(['--agent', 'codex', '--model', alias, '--scenario', 'types'], fake.env);
    const args = fake.args();
    expect(args[0]).toBe('exec');
    expect(args[args.indexOf('-m') + 1]).toBe(model);
    expect(args[args.indexOf('-C') + 1]).toBe(result.dir);
    expect(args[args.indexOf('-s') + 1]).toBe('workspace-write');
    expect(args).toEqual(expect.arrayContaining(['--ignore-user-config', '--ephemeral', 'mcp_servers.plumbline.default_tools_approval_mode="approve"']));
    // Codex's transcript does not name its model; the one asked for is the one that ran.
    expect(result).toMatchObject({ agent: 'codex', model, models: [model], exit: 0 });
  });

  it('puts the plumbline under test first on the path of the agent, also in a login shell', async () => {
    const fake = fakeAgent('copilot', '{}');
    await evaluate(['--scenario', 'types'], fake.env);
    expect(fake.read('plumbline')).toContain('plumbline-eval-bin-');
    expect(fake.read('zdotdir')).toContain('plumbline-eval-bin-'); // no user .zprofile or .zshrc to put another one before it
  });

  it.each([['claude', 'CLAUDE.md'], ['copilot', 'AGENTS.md']])('gives %s the instructions of the guide in %s when asked, and records it', async (agent, file) => {
    const fake = fakeAgent(agent, '{}');
    const guide = /```markdown\n([\s\S]*?)```/.exec(readFileSync(join(repo, 'docs/coding-agents.md'), 'utf8'))![1];
    const { result, line, history } = await evaluate(['--agent', agent, '--scenario', 'placement', '--snippet'], fake.env);
    expect(readFileSync(join(result.dir, file), 'utf8')).toBe(guide);
    expect(git(result.dir, 'status', '--porcelain').toString()).toBe(''); // part of the start, not of what the agent changed
    expect(line.variant).toMatch(/^snippet-[0-9a-f]{7}$/);
    const table = spawnSync(process.execPath, [join(scripts, 'eval-history.mjs'), '--history', history], { encoding: 'utf8' });
    expect(table.stdout).toContain(line.variant);
  });

  it('gives no instructions otherwise', async () => {
    const { result, line } = await evaluate(['--agent', 'claude', '--scenario', 'placement'], fakeAgent('claude', '{}').env);
    expect([existsSync(join(result.dir, 'CLAUDE.md')), 'variant' in line]).toEqual([false, false]);
  });

  it('refuses an agent it does not know', () => {
    const result = spawnSync(process.execPath, [script, '--agent', 'gemini'], { encoding: 'utf8' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Unknown agent: gemini');
  });
});
