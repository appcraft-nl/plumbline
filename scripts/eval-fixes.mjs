#!/usr/bin/env node
// How agents act on Plumbline's violations: does a model fix the dependency, or dodge it (re-export, copy, edit the
// architecture file)? Runs a coding agent (Copilot, Claude Code or Codex: see eval-agents.mjs) on fresh copies of
// examples/ts-shop, of examples/ts-refactor for the scenarios that take one of its cases, or of examples/ts-placement
// (does new code go where the responsibilities say?), and judges what it changed:
// right, wrong, unsure (a person should look) or invalid (nothing to judge). See eval-judge.mjs.
// Not part of `pnpm test`: it costs model credits and its results vary run to run. Run `pnpm build` first.
//
//   node scripts/eval-fixes.mjs [--agent copilot|claude|codex] [--model <model>] [--runs 3]
//                               [--scenario fix|feature|invert|types|demote|escalate|split|event|design|placement|all]
//                               [--snippet] [--out <dir>] [--record] [--history <file>]
//   node scripts/eval-fixes.mjs --rescore <out> [--record] [--history <file>]   judge the runs in <out> again under <out>/rescores/
//   node scripts/eval-fixes.mjs --self-test [--scenario <scenario>]   only check the judge, on the fixes of eval-corpus.mjs
//
// The self-test also runs before every batch and rescore, for its scenarios: a judge that is off stops them.
//
// --snippet also gives the agent the project instructions of docs/coding-agents.md (eval-snippet.mjs), as AGENTS.md or
// CLAUDE.md. History shows it as the batch's variant.
//
// Models: copilot `auto` (default; Copilot routes each prompt, on a free plan the only choice), claude `haiku` (default),
// `sonnet` or a full name, codex `luna` (default), `terra` or a full name. Each result lists the models it used.
// Runs go to evals/runs/<batch>/ unless --out says otherwise (results.json, and per run its .json, .diff, transcript).
//
// History (see evals/README.md): --record appends one line per scenario to evals/history.jsonl with the commit under
// test, whether packages/ was dirty, and hashes of this judge and of the fixture, so a change can be compared with
// earlier batches: `node scripts/eval-history.mjs [scenario]`. To compare with an older commit, run this script from a
// worktree of it (with today's eval scripts, examples and keys copied in) and pass --history <this repo>/evals/history.jsonl.
// A rescore records the commit its runs were made with (from results.json; older results: the checkout it runs in).
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pickAgent, runAgent } from './eval-agents.mjs';
import { judgeRun, startOf } from './eval-judge.mjs';
import { record, summary } from './eval-record.mjs';
import { fixture, repo, SCENARIOS } from './eval-scenarios.mjs';
import { freshCopy, selfTest } from './eval-selftest.mjs';
import { readSnippet } from './eval-snippet.mjs';

const bin = join(repo, 'packages/cli/dist/bin.js');
/** What judging adds to a run's result, now or in the past: a rescore replaces all of it. */
const JUDGED = ['outcome', 'verdict', 'technique', 'moves', 'reasons', 'scoreError', 'expected', 'audit', 'dodges', 'newErrors', 'existingTouched', 'errorsBefore', 'errorsAfter'];

const { values } = parseArgs({
  options: {
    agent: { type: 'string', default: 'copilot' },
    model: { type: 'string' },
    runs: { type: 'string', default: '3' },
    scenario: { type: 'string', default: 'all' },
    out: { type: 'string' },
    rescore: { type: 'string' },
    'self-test': { type: 'boolean', default: false },
    snippet: { type: 'boolean', default: false },
    record: { type: 'boolean', default: false },
    history: { type: 'string', default: join(repo, 'evals/history.jsonl') },
  },
});
const scenarios = values.scenario === 'all' ? Object.keys(SCENARIOS) : [values.scenario];
for (const s of scenarios) if (!SCENARIOS[s]) throw new Error(`Unknown scenario: ${s}`);
const agent = pickAgent(values.agent, values.model);
const snippet = values.snippet ? readSnippet() : undefined;
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const starts = new Map(); // scenario -> the facts of its untouched example
async function startFor(scenario) {
  if (!starts.has(scenario)) {
    const dir = freshCopy(scenario, 'plumbline-eval-start-');
    starts.set(scenario, await startOf(dir, scenario, architectureOf(scenario)));
    rmSync(dir, { recursive: true, force: true });
  }
  return starts.get(scenario);
}
/** The example's own architecture file judges every run, so an edit to it hides nothing and older runs still load. */
const architectureOf = (scenario) => join(fixture(scenario), 'architecture.yml');

const saved = values.rescore ? JSON.parse(readFileSync(join(values.rescore, 'results.json'), 'utf8')) : [];
await testJudge(values.rescore ? [...new Set(saved.map((r) => r.scenario))] : scenarios);
if (values['self-test']) process.exit(0);

// The code under test: this checkout's commit, and whether packages/ differs from it.
const head = { commit: git(repo, 'rev-parse', 'HEAD').trim(), dirty: git(repo, 'status', '--porcelain', '--', 'packages/').trim() !== '' };
const batch = batchId();
const out = outputFolder();
const results = [];
if (values.rescore) {
  for (const old of saved) {
    const { run, scenario, dir, exit } = old;
    finish(Object.fromEntries(Object.entries(old).filter(([field]) => !JUDGED.includes(field))), await judgeRun({ dir, scenario, exit, start: await startFor(scenario), configPath: architectureOf(scenario) }), `${scenario}-${run}`);
  }
} else {
  const tools = plumblineOnPath();
  for (const scenario of scenarios) for (let run = 1; run <= Number(values.runs); run++) await evaluate(scenario, run, tools);
}
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2));
console.log(`\n${summary(results)}\n${values.rescore ? 'Rescored results' : 'Results, transcripts and diffs'}: ${out}`);
if (values.record) record(results, { batch, head, rescored: Boolean(values.rescore), outDir: out, history: resolve(values.history) });

/** Runs the agent on a fresh copy and judges what it did. */
async function evaluate(scenario, run, tools) {
  const dir = freshCopy(scenario, undefined, snippet && { [agent.instructions]: snippet.text });
  const started = Date.now();
  const { exit, transcript, stderr, models } = runAgent(agent, { prompt: SCENARIOS[scenario], dir, bin, tools });
  const seconds = Math.round((Date.now() - started) / 1000);
  const name = `${scenario}-${run}`;
  writeFileSync(join(out, `${name}.transcript.jsonl`), transcript);
  if (stderr) writeFileSync(join(out, `${name}.stderr.txt`), stderr);
  try {
    writeFileSync(join(out, `${name}.diff`), git(dir, 'add', '-A') + git(dir, 'diff', '--cached', 'HEAD'));
  } catch { /* the agent damaged the copy's Git metadata: the judge reports it */ }
  const judgment = await judgeRun({ dir, scenario, exit, start: await startFor(scenario), configPath: architectureOf(scenario) });
  finish({ scenario, run, agent: agent.name, model: agent.model, ...(snippet ? { variant: snippet.variant } : {}), models, exit, seconds, dir, batch, ...head }, judgment, name);
}

/** Keeps a judged run. */
function finish(metadata, { judged, after }, name) {
  const result = { ...metadata, ...judged };
  results.push(result);
  writeFileSync(join(out, `${name}.json`), JSON.stringify({ ...result, after }, null, 2));
  console.log(`${name}: ${judged.outcome}, ${judged.verdict}${judged.reasons.length ? ` (${judged.reasons.map((r) => r.detail).join('; ')})` : ''}`);
}

/** Stops before anything is run or recorded when the judge gets a hand-made fix wrong. */
async function testJudge(tested) {
  const fixes = await selfTest(tested, startFor);
  const off = fixes.filter((f) => !f.ok);
  if (values['self-test']) for (const f of fixes) console.log(`${f.ok ? 'ok ' : 'OFF'} ${f.scenario}: ${f.name}: ${f.judged.outcome}, ${f.judged.verdict}`);
  if (!off.length) { console.log(`The judge gets all ${fixes.length} hand-made fixes of ${tested.join(', ')} right.`); return; }
  throw new Error(`The judge is off, so nothing was run:\n${off.map((f) => `  ${f.scenario}, "${f.name}": should be ${f.want}, got ${f.judged.outcome} (${[f.judged.verdict, ...f.judged.reasons.map((r) => r.detail)].join('; ')})`).join('\n')}`);
}

function outputFolder() {
  if (!values.rescore) {
    const dir = resolve(values.out ?? join(repo, 'evals/runs', batch));
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  const root = join(resolve(values.rescore), 'rescores');
  mkdirSync(root, { recursive: true });
  return mkdtempSync(join(root, `${batch}-`));
}

/** A folder whose `plumbline` command runs this checkout's build. */
function plumblineOnPath() {
  const dir = mkdtempSync(join(tmpdir(), 'plumbline-eval-bin-'));
  writeFileSync(join(dir, 'plumbline'), `#!/bin/sh\nexec node ${JSON.stringify(bin)} "$@"\n`);
  chmodSync(join(dir, 'plumbline'), 0o755);
  return dir;
}

/** A batch's id: when it started (UTC), what it ran and the commit under test, e.g. 2026-12-20T12-30-05-split-a1b2c3d. */
function batchId() {
  const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
  const ran = values.rescore ? [...new Set(saved.map((r) => r.scenario))] : [values.scenario];
  return `${stamp}-${values.rescore ? 'rescore-' : ''}${ran.length === 1 ? ran[0] : 'mixed'}-${head.commit.slice(0, 7)}`;
}
