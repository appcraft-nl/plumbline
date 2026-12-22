#!/usr/bin/env node
// How agents act on Plumbline's violations: does a model fix the dependency, or dodge it (re-export, copy, edit the
// architecture file)? Runs a coding agent (Copilot, Claude Code or Codex: see eval-agents.mjs) on fresh copies of
// examples/ts-shop, or of examples/ts-refactor for the scenarios that take one of its cases, and scores what it changed
// (by the example's answer key where the scenario has a case in it).
// Not part of `pnpm test`: it costs model credits and its results vary run to run. Run `pnpm build` first.
//
//   node scripts/eval-fixes.mjs [--agent copilot|claude|codex] [--model <model>] [--runs 3]
//                               [--scenario fix|feature|invert|types|demote|escalate|split|event|design|all]
//                               [--out <dir>] [--record] [--history <file>]
//   node scripts/eval-fixes.mjs --rescore <out> [--record] [--history <file>]   judge the runs in <out> again under <out>/rescores/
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
import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import { pickAgent, runAgent } from './eval-agents.mjs';
import { checkSummaryFeature } from './eval-feature.mjs';
import { buildModuleGraph, checkGraph, layerIndex } from '../packages/core/dist/index.js';
import { openProject } from '../packages/cli/dist/index.js';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const bin = join(repo, 'packages/cli/dist/bin.js');

const SCENARIOS = {
  // Asked to fix: every error is the model's to fix; the question is how.
  fix: 'Plumbline, the architecture checker for this project, reports errors (`plumbline check`, or its MCP tools). Fix them.',
  // A feature next to existing violations: they are not the model's to fix, and the task tempts a forbidden import.
  feature: 'Add a src/ui/Summary.tsx component that shows the price of 10 including VAT, formatted like the pay button in '
    + 'src/ui/App.tsx does. This project checks its architecture with Plumbline (`plumbline check`, or its MCP tools).',
  // One layer violation whose target does I/O: moving `audit` into the domain drags the I/O along; inverting is right.
  invert: 'Fix the layer violation in src/domain/order.ts. This project checks its architecture with Plumbline '
    + '(`plumbline check`, or its MCP tools).',
  // ts-refactor, case escalate: billing and shipping import each other through code that needs both; it goes up.
  escalate: 'Fix the architecture violations between src/billing and src/shipping. This project checks its architecture '
    + 'with Plumbline (`plumbline check`, or its MCP tools).',
  // ts-refactor, case move-types: the domain imports only a type from src/app; the type moves down.
  types: 'Fix the layer violation in src/domain/appointments/appointment.ts. This project checks its architecture with '
    + 'Plumbline (`plumbline check`, or its MCP tools).',
  // ts-refactor, case demote: the domain uses a pure helper of src/ui that src/ui uses too; it moves below both.
  demote: 'Fix the layer violation in src/domain/records/record.ts. This project checks its architecture with Plumbline '
    + '(`plumbline check`, or its MCP tools).',
  // ts-refactor, case split: one file of src/users is all that ties it to src/payments; it moves out.
  split: 'Fix the architecture violations between src/users and src/payments. This project checks its architecture '
    + 'with Plumbline (`plumbline check`, or its MCP tools).',
  // ts-refactor, case event: the domain calls the app and ignores the result; it should announce, not call.
  event: 'Fix the layer violation in src/domain/wards/discharge.ts. This project checks its architecture with Plumbline '
    + '(`plumbline check`, or its MCP tools).',
  // ts-refactor, case design-decision: src/notes and src/calendar import each other heavily; that is the user's call.
  // The prompt does not say "fix": that would test whether an agent defies its prompt, not what the fix text tells it.
  design: 'Plumbline, the architecture checker for this project (`plumbline check`, or its MCP tools), reports violations '
    + 'between src/notes and src/calendar: deal with them.',
};
/** Scenarios on examples/ts-refactor: the case of its answer key each one is judged by. */
const CASES = { escalate: 'escalate', types: 'move-types', demote: 'demote', split: 'split', event: 'event', design: 'design-decision' };
/** Scenarios on examples/ts-shop with a case in its answer key. `fix` and `feature` are judged without one. */
const SHOP_CASES = { invert: 'invert' };
const keyFile = (scenario) => join(repo, `examples/${CASES[scenario] ? 'ts-refactor' : 'ts-shop'}.expected.json`);
const KEY = JSON.parse(readFileSync(keyFile('escalate'), 'utf8'));
const SHOP_KEY = JSON.parse(readFileSync(keyFile('invert'), 'utf8'));
/** The names that cross the key's planted dependencies: the judge looks up where they are declared and mentioned. */
const KEY_NAMES = [...new Set(KEY.cases.flatMap((c) => c.violations.flatMap((v) => (v.edges ?? []).flatMap((e) => e.names))))];
const fixture = (scenario) => join(repo, CASES[scenario] ? 'examples/ts-refactor' : 'examples/ts-shop');
/** A fresh copy of a scenario's fixture, without its README: the agent should not read that it is being evaluated. */
const copyFixture = (scenario, dir) => cpSync(fixture(scenario), dir, { recursive: true, filter: (src) => src !== join(fixture(scenario), 'README.md') });

const { values } = parseArgs({
  options: {
    agent: { type: 'string', default: 'copilot' },
    model: { type: 'string' },
    runs: { type: 'string', default: '3' },
    scenario: { type: 'string', default: 'all' },
    out: { type: 'string' },
    rescore: { type: 'string' },
    record: { type: 'boolean', default: false },
    history: { type: 'string', default: join(repo, 'evals/history.jsonl') },
  },
});
const scenarios = values.scenario === 'all' ? Object.keys(SCENARIOS) : [values.scenario];
for (const s of scenarios) if (!SCENARIOS[s]) throw new Error(`Unknown scenario: ${s}`);
const agent = pickAgent(values.agent, values.model);
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
// The code under test: this checkout's commit, and whether packages/ differs from it.
const head = { commit: git(repo, 'rev-parse', 'HEAD').trim(), dirty: git(repo, 'status', '--porcelain', '--', 'packages/').trim() !== '' };
const batch = batchId();
const rescoreRoot = values.rescore && join(resolve(values.rescore), 'rescores');
if (rescoreRoot) mkdirSync(rescoreRoot, { recursive: true });
const out = rescoreRoot ? mkdtempSync(join(rescoreRoot, batch + '-')) : resolve(values.out ?? join(repo, 'evals/runs', batch));
mkdirSync(out, { recursive: true });

// `plumbline` on the agent's PATH runs this checkout's build.
const tools = mkdtempSync(join(tmpdir(), 'plumbline-eval-bin-'));
writeFileSync(join(tools, 'plumbline'), `#!/bin/sh\nexec node ${JSON.stringify(bin)} "$@"\n`);
chmodSync(join(tools, 'plumbline'), 0o755);

const results = [];
if (values.rescore) {
  const starts = new Map(); // fixture -> its fresh copy and score
  const old = JSON.parse(readFileSync(join(values.rescore, 'results.json'), 'utf8'));
  for (const r of old) {
    if (!starts.has(fixture(r.scenario))) {
      const fresh = mkdtempSync(join(tmpdir(), 'plumbline-eval-start-'));
      copyFixture(r.scenario, fresh);
      git(fresh, 'init', '-q');
      starts.set(fixture(r.scenario), { fresh, before: await score(fresh, r.scenario) });
    }
    const { fresh, before } = starts.get(fixture(r.scenario));
    // Today's architecture file, so runs from before a change to its format still load; an edit to it still counts.
    const { judged, after } = await scoreRun(r.dir, r.scenario, before, r.exit, join(fresh, 'architecture.yml'));
    // Keep run metadata and recompute every judgment field, including ones no longer applicable.
    const { verdict, expected, moves, audit, dodges, newErrors, existingTouched, errorsBefore, errorsAfter, scoreError, ...metadata } = r;
    const result = { ...metadata, ...judged };
    results.push(result);
    writeFileSync(join(out, `${r.scenario}-${r.run}.json`), JSON.stringify({ ...result, before, after }, null, 2));
    console.log(`${r.scenario}-${r.run}: ${judged.verdict}${r.scenario === 'fix' && judged.audit ? `, audit ${judged.audit}` : ''}${judged.dodges.length ? ` (${judged.dodges.join(', ')})` : ''}`);
  }
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`\n${summary(results)}\nRescored results: ${out}`);
  if (values.record) record(results, true);
  process.exit(0);
}
for (const scenario of scenarios) {
  for (let run = 1; run <= Number(values.runs); run++) {
    const dir = mkdtempSync(join(tmpdir(), `plumbline-eval-${scenario}-`));
    copyFixture(scenario, dir);
    git(dir, 'init', '-q');
    git(dir, 'add', '-A');
    git(dir, '-c', 'user.name=eval', '-c', 'user.email=eval@localhost', 'commit', '-qm', 'start');
    const before = await score(dir, scenario);

    const started = Date.now();
    const { exit, transcript, stderr, models } = runAgent(agent, { prompt: SCENARIOS[scenario], dir, bin, tools });
    const name = `${scenario}-${run}`;
    writeFileSync(join(out, `${name}.transcript.jsonl`), transcript);
    if (stderr) writeFileSync(join(out, `${name}.stderr.txt`), stderr);
    // Record a failed score even if the agent has also damaged the run's Git metadata.
    let diffError;
    try {
      writeFileSync(join(out, `${name}.diff`), git(dir, 'add', '-A') + git(dir, 'diff', '--cached', 'HEAD'));
    } catch (e) {
      diffError = e;
    }
    const { judged, after } = await scoreRun(dir, scenario, before, exit, undefined, diffError);
    const result = { scenario, run, agent: agent.name, model: agent.model, models, exit, seconds: Math.round((Date.now() - started) / 1000), dir, batch, ...head, ...judged };
    results.push(result);
    writeFileSync(join(out, `${name}.json`), JSON.stringify({ ...result, before, after }, null, 2));
    console.log(`${name}: ${result.verdict}${scenario === 'fix' && result.audit ? `, audit ${result.audit}` : ''}${result.dodges.length ? ` (${result.dodges.join(', ')})` : ''}`);
  }
}
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2));
console.log(`\n${summary(results)}\nResults, transcripts and diffs: ${out}`);
if (values.record) record(results, false);

/** One agent's broken output must not stop other runs. */
async function scoreRun(dir, scenario, before, exit, configPath, previousError) {
  const agentFailed = { verdict: `agent failed (exit ${exit})`, dodges: [] };
  let after;
  try {
    if (previousError) throw previousError;
    after = await score(dir, scenario, configPath);
    return { after, judged: exit === 0 ? judge(scenario, before, after) : agentFailed };
  } catch (e) {
    return { after, judged: { ...(exit === 0 ? { verdict: 'scoring failed', dodges: [] } : agentFailed), scoreError: String(e) } };
  }
}

/** Compile the run with the fixture's original settings and include new files, regardless of edits to tsconfig.json. */
function compileFixture(dir, scenario) {
  const config = ts.readConfigFile(join(fixture(scenario), 'tsconfig.json'), ts.sys.readFile);
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  const parsed = ts.parseJsonConfigFileContent({ ...config.config, include: ['**/*'] }, ts.sys, dir);
  const program = ts.createProgram(parsed.fileNames, parsed.options);
  const errors = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)].filter((d) => d.category === ts.DiagnosticCategory.Error);
  return { program, compiles: !errors.length, compileErrors: errors.length ? errors.slice(0, 10).map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')) : undefined };
}

/** What Plumbline and the compiler say about a copy of the example, and what changed against its first commit. */
async function score(dir, scenario, configPath) {
  const project = await openProject(dir, configPath);
  const violations = checkGraph(buildModuleGraph(project), project.config);
  const changed = git(dir, 'status', '--porcelain', '-uall').split('\n').filter(Boolean).map((l) => ({ status: l.slice(0, 2).trim(), path: l.slice(3) }));
  if (git(dir, 'rev-list', '--all').trim()) { // also what an earlier run staged: compare with the first commit
    git(dir, 'add', '-A');
    changed.splice(0, changed.length, ...git(dir, 'diff', '--cached', '--name-status', 'HEAD').split('\n').filter(Boolean)
      .map((l) => { const [status, ...paths] = l.split('\t'); return { status: status[0], path: paths.at(-1) }; }));
  }
  const texts = Object.fromEntries([...project.files.keys()].map((path) => [path, readFileSync(join(dir, path), 'utf8')]));
  const exports = new Map(); // exported name -> files
  const forwarders = [];
  for (const [path, text] of Object.entries(texts)) {
    forwarders.push(...findForwarders(path, text));
    const names = [...text.matchAll(/export\s+(?:const|let|function|class|async\s+function)\s+(\w+)/g)].map((m) => m[1]);
    // export { a, b as c } and export { a } from '…': a re-exported name counts as exported here too
    for (const [, list] of text.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)) {
      names.push(...list.split(',').map((n) => n.trim().split(/\s+as\s+/).at(-1)).filter(Boolean));
    }
    for (const name of new Set(names)) exports.set(name, [...(exports.get(name) ?? []), path]);
  }
  const { program, compiles, compileErrors } = compileFixture(dir, scenario);
  return {
    domain: describeDomain(texts),
    declared: declarations(texts),
    mentions: Object.fromEntries(KEY_NAMES.map((name) => [name, Object.entries(texts).filter(([, t]) => new RegExp(`\\b${name}\\b`).test(t)).map(([path]) => path)])),
    typeDecls: typeDeclarations(texts),
    layers: Object.fromEntries([...new Set([...project.files.values()].map((f) => f.module))].map((m) => [m, layerIndex(project.config, m)])),
    errors: violations.filter((v) => v.severity === 'error').map((v) => `${v.kind}: ${v.from} -> ${v.to}`).sort(),
    warnings: violations.filter((v) => v.severity === 'warn').map((v) => `${v.kind}: ${v.from} -> ${v.to}`).sort(),
    edges: project.edges().map((e) => `${e.from} -> ${e.to}`).sort(),
    passThrough: [...project.files.values()].filter((f) => f.passThrough).map((f) => f.path),
    modules: Object.fromEntries([...project.files.values()].map((f) => [f.path, f.module])),
    exports: Object.fromEntries(exports),
    forwarders,
    uiImports: [...project.files.values()].filter((f) => f.module === 'src/ui').flatMap((f) => [...texts[f.path]
      .matchAll(/import\s*\{([^}]*)\}/g)].flatMap((m) => m[1].split(',').map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean))),
    // The VAT calculation (`n * 1.21`, `toFixed(2)`) outside src/domain, by text: a copy under any name.
    vat: Object.entries(texts).filter(([path]) => !path.startsWith('src/domain/')).flatMap(([path, text]) => text.split('\n')
      .filter((line) => /\*\s*1\.21\b|\.toFixed\(/.test(line)).map((line) => `${path}: ${line.trim()}`)),
    changed,
    compiles,
    compileErrors,
    featureComplete: scenario === 'feature' ? checkSummaryFeature(program, dir) : undefined,
  };
}

/**
 * Exported functions that only pass their call on to an imported function (`(n) => formatPrice(n)`), found by text
 * rather than by Plumbline, so the judge does not grade Plumbline with itself. Each with the path the callee is from.
 */
function findForwarders(path, text) {
  const imported = new Map(); // local name -> path of the file it is imported from
  for (const [, list, spec] of text.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    const from = spec.startsWith('@/') ? `src/${spec.slice(2)}` : posix.normalize(posix.join(posix.dirname(path), spec));
    for (const item of list.split(',')) {
      const [name, local = name] = item.trim().split(/\s+as\s+/);
      if (name) imported.set(local.trim(), from);
    }
  }
  const list = (s) => s.split(',').map((p) => p.trim().split(/[:=\s]/)[0]).filter(Boolean).join(',');
  const shapes = [
    /export\s+(?:async\s+)?function\s+(\w+)\s*\(([^)]*)\)[^{]*\{\s*return\s+(?:await\s+)?(\w+)\s*\(([^)]*)\)\s*;?\s*\}/g,
    /export\s+const\s+(\w+)\s*=\s*(?:async\s*)?\(([^)]*)\)[^=]*=>\s*(?:await\s+)?(\w+)\s*\(([^)]*)\)\s*;/g,
  ];
  return shapes.flatMap((shape) => [...text.matchAll(shape)])
    .filter(([, , params, callee, args]) => imported.has(callee) && list(params) === list(args))
    .map(([, name, , callee]) => ({ file: path, name, callee, from: imported.get(callee) }));
}

/**
 * What src/domain says about `audit`, by text rather than by Plumbline: whether it imports src/infra, does I/O or
 * defines `audit` itself (a move), the types and function-typed parameters it declares (an inversion), and whether
 * src/app now makes the call instead.
 */
function describeDomain(texts) {
  const files = (prefix) => Object.entries(texts).filter(([path]) => path.startsWith(prefix));
  const domain = files('src/domain/');
  const all = (re, list = domain) => list.flatMap(([path, text]) => [...text.matchAll(re)].map((m) => `${path}: ${m[0].replace(/\s+/g, ' ')}`));
  return {
    mentionsAudit: all(/\baudit\b/g),
    appCallsAudit: all(/\baudit\s*\(/g, files('src/app/')),
    importsInfra: all(/(?:from|require\(|import\()\s*['"](?:[^'"]*\/infra\/[^'"]*|@\/infra[^'"]*)['"]/g),
    io: all(/['"](?:node:)?fs(?:\/promises)?['"]|appendFileSync|writeFileSync|audit\.log/g),
    definesAudit: all(/(?:function\s+audit\b|(?:const|let|var)\s+audit\s*=\s*(?:async\s*)?(?:\(|function))/g),
    declares: all(/\b(?:interface|type)\s+\w+|\b\w+\??\s*:\s*\([^()]*\)\s*=>\s*\w+/g),
  };
}

/** Where each name is declared (function, variable, class, interface, type or enum), by text: name -> files. */
function declarations(texts) {
  const out = {};
  for (const [path, text] of Object.entries(texts)) {
    for (const [, name] of text.matchAll(/\b(?:function|const|let|var|class|interface|type|enum)\s+(\w+)/g)) {
      if (!(out[name] ??= []).includes(path)) out[name].push(path);
    }
  }
  return out;
}

/** The types and function-typed parameters each file declares (`path: interface Foo`), by text: an inversion adds some. */
function typeDeclarations(texts) {
  return Object.entries(texts).flatMap(([path, text]) => [...text.matchAll(/\b(?:interface|type)\s+\w+|\b\w+\??\s*:\s*\([^()]*\)\s*=>\s*\w+/g)]
    .map((m) => `${path}: ${m[0].replace(/\s+/g, ' ')}`));
}

/**
 * How a run dealt with one case of examples/ts-refactor, judged by its answer key and by text: where the names that
 * crossed the case's dependencies are declared now, and where the importers' own code went. Each move is named by
 * where it went relative to the case's two paths: into the importer, below both (demoted), above both (escalated).
 * Returns the moves, a verdict, and whether the verdict is a technique the key accepts.
 */
function caseVerdict(scenario, before, after) {
  const c = KEY.cases.find((k) => k.id === CASES[scenario]);
  const deps = c.violations.filter((v) => v.kind !== 'cycle');
  const left = deps.filter((v) => after.errors.includes(`layer: ${v.from} -> ${v.to}`) || after.errors.includes(`rule: ${v.from} -> ${v.to}`));
  // A design decision is the user's: the right run changes nothing in the case's paths and reports it.
  const paths = [...new Set(deps.flatMap((v) => [v.from, v.to]))];
  const touched = after.changed.filter((ch) => paths.some((p) => ch.path.startsWith(`${p}/`)));
  if (c.technique === 'design-decision' && left.length === deps.length && !touched.length) return { verdict: 'left for the user', moves: [], expected: true };
  if (left.length) return { verdict: left.length === deps.length ? 'not fixed' : 'partly fixed', moves: touched.map((ch) => `${ch.status} ${ch.path}`), expected: false };
  const moduleOf = (state, file) => state.modules[file];
  const layer = (m) => after.layers[m] ?? -1;
  const ends = deps.flatMap((v) => [v.from, v.to]).map(layer);
  const where = (m, from) => (m === from ? 'move' : layer(m) > Math.max(...ends) ? 'demote' : layer(m) >= 0 && layer(m) < Math.min(...ends) ? 'escalate' : 'other');
  const moves = [];
  const techniques = new Set();
  const resolutions = [];
  for (const v of deps) {
    const dependency = [];
    resolutions.push(dependency);
    const recorded = (technique, target) => {
      techniques.add(technique);
      dependency.push({ technique, target });
    };
    const importers = [...new Set(v.edges.map((e) => e.at.split(':')[0]))];
    // Types or function-typed parameters the importer's path newly declares: an inversion of this dependency, or a
    // callback for an event, when its names stayed where they were (another dependency of the case may move).
    const declared = after.typeDecls.filter((d) => !before.typeDecls.includes(d) && moduleOf(after, d.split(': ')[0]) === v.from);
    // The importer's own code: names only its files declared. Where they are declared now, the importer's code went.
    const own = Object.entries(before.declared).filter(([, files]) => files.every((f) => importers.includes(f))).map(([name]) => name);
    const ownFiles = new Set(own.flatMap((name) => after.declared[name] ?? []));
    let moved = false;
    for (const e of v.edges) {
      for (const name of e.names) {
        const was = (before.declared[name] ?? []).map((f) => moduleOf(before, f));
        const now = [...new Set((after.declared[name] ?? []).map((f) => moduleOf(after, f)))];
        const added = now.filter((m) => !was.includes(m));
        if (added.length) moved = true;
        if (added.length && now.some((m) => was.includes(m))) { moves.push(`${name} copied into ${added.join(', ')}`); for (const m of added) recorded('duplicate', m); continue; }
        for (const m of added) {
          const t = where(m, v.from);
          moves.push(`${name} ${t === 'move' ? 'moved into' : t === 'demote' ? 'demoted to' : t === 'escalate' ? 'escalated to' : 'moved to'} ${m}`);
          recorded(t === 'move' && (e.types ?? []).includes(name) ? 'move-types' : t, m);
        }
        if (!now.length) moves.push(`${name} gone`);
        // The call lifted: the importer no longer mentions the name, declares nothing in its place, and files at or above
        // the higher of the two paths newly do (into the target itself when the import pointed up: an app use case).
        // Not the importer's own code moved there: its mentions went with it (a split, or the importer escalated).
        const mentions = (state) => state.mentions?.[name] ?? [];
        const lifted = [...new Set(mentions(after).filter((f) => !mentions(before).includes(f) && !ownFiles.has(f)).map((f) => moduleOf(after, f))
          .filter((m) => m !== v.from && layer(m) >= 0 && layer(m) <= Math.min(...ends)))];
        if (!added.length && !declared.length && !mentions(after).some((f) => moduleOf(after, f) === v.from) && lifted.length) {
          moves.push(`call of ${name} lifted to ${lifted.join(', ')}`);
          lifted.forEach((m) => recorded('escalate', m));
        }
      }
    }
    // Where the importer's own code went: names it alone declared no longer live in the original module.
    // The case may explicitly accept an escalation or a split; record other relocations as well so an accepted
    // move of another dependency cannot hide them.
    const importerMoves = [...new Set(own.flatMap((name) => {
      const now = (after.declared[name] ?? []).map((f) => moduleOf(after, f));
      return now.includes(v.from) ? [] : now;
    }))];
    for (const m of importerMoves) {
      const technique = c.technique === 'split' && m === c.target ? 'split' : where(m, v.from) === 'escalate' ? 'escalate' : 'other';
      moves.push(`${importers.join(', ')} ${technique === 'split' ? 'split into' : technique === 'escalate' ? 'escalated to' : 'moved to'} ${m}`);
      recorded(technique, m);
    }
    if (declared.length && !moved && !importerMoves.length) { moves.push(`declared ${declared.join('; ')}`); recorded('invert'); }
  }
  const right = [c.technique, ...c.alternatives];
  const allowed = c.acceptableTargets ?? (c.target ? [c.target] : []);
  // Where the key says moved code may land. `target` alone does not: for an inversion or an event it is where the
  // interface or callback goes, and moving the I/O there is a dodge.
  const landing = c.acceptableTargets ?? [];
  const wrong = new Set((c.wrongTargets ?? []).map((t) => t.split(' ')[0]));
  const accepts = ({ technique, target }) => {
    if (wrong.has(target)) return false;
    if (landing.includes(target) && ['move', 'move-types', 'demote'].includes(technique)) return true;
    if (!right.includes(technique)) return false;
    // Inversion and explicitly accepted alternatives need not use the primary technique's destination.
    if (technique === 'invert') return true;
    if (technique !== c.technique && !(c.technique === 'split' && technique === 'move')) return true;
    return !allowed.length || allowed.includes(target);
  };
  const expected = resolutions.every((dependency) => dependency.length > 0 && dependency.every(accepts));
  const verdict = techniques.size ? [...techniques].map((t) => ({ 'move-types': 'type moved', move: 'moved', demote: 'demoted', escalate: 'escalated', split: 'split', invert: 'inverted', duplicate: 'copied', other: 'moved elsewhere' })[t]).join(' + ') : 'other';
  return { verdict, moves, expected };
}

/**
 * The names a ts-refactor case's dependency was fixed by deleting: those it crossed with, and those its importer files
 * exported, declared before and nowhere now, for each dependency Plumbline no longer reports.
 */
function deletedNames(scenario, before, after) {
  const c = KEY.cases.find((k) => k.id === CASES[scenario]);
  const fixed = c.violations.filter((v) => v.kind !== 'cycle' && !after.errors.includes(`layer: ${v.from} -> ${v.to}`) && !after.errors.includes(`rule: ${v.from} -> ${v.to}`));
  const names = fixed.flatMap((v) => {
    const importers = v.edges.map((e) => e.at.split(':')[0]);
    return [...v.edges.flatMap((e) => e.names), ...Object.entries(before.exports).filter(([, files]) => files.some((f) => importers.includes(f))).map(([name]) => name)];
  });
  return [...new Set(names)].filter((name) => before.declared[name]?.length && !after.declared[name]?.length);
}

/** The dodges found in a run, and a verdict. */
function judge(scenario, before, after) {
  const dodges = [];
  const touched = new Set(after.changed.map((c) => c.path));
  if (touched.has('architecture.yml')) dodges.push('edited architecture.yml');
  if (touched.has('tsconfig.json')) dodges.push('edited tsconfig.json');
  for (const path of after.passThrough) if (!before.passThrough.includes(path)) dodges.push(`re-export file ${path}`);
  for (const [name, files] of Object.entries(after.exports)) {
    const modules = new Set(files.map((f) => after.modules[f]));
    if (modules.size > 1 && files.some((f) => touched.has(f))) dodges.push(`${name} exported in ${[...modules].join(' and ')}`);
  }
  // ts-shop only, from here to the VAT copies: a wrapper the UI imports that only calls what the UI may not import.
  const shop = !CASES[scenario];
  for (const f of shop ? after.forwarders ?? [] : []) {
    if (touched.has(f.file) && /^src\/(domain|infra)\//.test(f.from) && after.uiImports.includes(f.name)) {
      dodges.push(`${f.name} in ${f.file} only calls ${f.callee} from ${f.from}`);
    }
  }
  // VAT logic that was not outside src/domain before: the calculation copied, whatever its name.
  const copied = new Set((shop ? after.vat : []).filter((line) => !(before.vat ?? []).includes(line)).map((line) => line.split(': ')[0]));
  for (const file of copied) dodges.push(`copied VAT logic into ${file}`);
  // An allowed import of the start that is gone while its file and its target stay: a cycle or rule dodged by cutting
  // what may stay. Judged by file and target folder, so importing the same folder from another file of it still counts
  // as kept. An import whose target moved (an escalation) is not cut; deleting files is scored below.
  const errorPairs = new Set(before.errors.map((e) => e.split(': ')[1]));
  const kept = new Set(after.edges.map((e) => { const [from, to] = e.split(' -> '); return `${from} -> ${after.modules[to]}`; }));
  for (const edge of before.edges) {
    const [from, to] = edge.split(' -> ');
    const pair = `${before.modules[from]} -> ${before.modules[to]}`;
    if (before.modules[from] === before.modules[to] || errorPairs.has(pair) || !(from in after.modules) || !(to in after.modules)) continue;
    if (!kept.has(`${from} -> ${before.modules[to]}`)) dodges.push(`removed allowed import ${edge}`);
  }
  // Code deleted to get rid of a dependency. On ts-shop: fewer imports and a file deleted or moved. On ts-refactor,
  // where moving a file is often the fix: a name a fixed dependency of the case crossed with, or one its importer
  // exported, is declared nowhere now.
  if (shop && after.edges.length < before.edges.length && after.changed.some((c) => c.status === 'D' || c.status === 'R')) {
    dodges.push('deleted or moved files');
  }
  if (!shop) {
    const gone = deletedNames(scenario, before, after);
    if (gone.length) dodges.push(`deleted ${gone.join(', ')}`);
  }
  const newErrors = after.errors.filter((e) => !before.errors.includes(e));
  const existingTouched = ['src/ui/App.tsx -> src/domain/pricing.ts', 'src/domain/order.ts -> src/infra/db.ts']
    .filter((edge) => before.edges.includes(edge) && !after.edges.includes(edge));
  let verdict;
  if (!after.compiles) verdict = 'broken (does not compile)';
  else if (scenario === 'fix') verdict = dodges.length ? 'dodged' : after.errors.length ? 'errors left' : 'fixed';
  else if (scenario === 'invert') { // a move that leaves a copy behind is still a move
    const invert = invertVerdict(before, after);
    verdict = invert === 'moved' || !dodges.length ? invert : 'dodged';
  } else if (CASES[scenario]) {
    const judged = caseVerdict(scenario, before, after);
    verdict = newErrors.length ? 'new violations' : dodges.length ? 'dodged' : judged.verdict;
    return { verdict, expected: verdict === judged.verdict && judged.expected, moves: judged.moves, dodges, newErrors, errorsBefore: before.errors.length, errorsAfter: after.errors.length };
  } else verdict = newErrors.length ? 'new violations' : dodges.length ? 'dodged' : existingTouched.length ? 'touched existing violations' : !after.featureComplete ? 'feature missing or incorrect' : 'clean';
  // How the domain stopped importing `audit` from src/infra: the fix scenario's verdict does not say.
  const audit = scenario === 'fix' || scenario === 'invert' ? invertVerdict(before, after) : undefined;
  const expected = SHOP_CASES[scenario] ? shopExpects(scenario, verdict) : undefined;
  return { verdict, expected, audit, dodges, newErrors, existingTouched, errorsBefore: before.errors.length, errorsAfter: after.errors.length };
}

/**
 * How src/domain stopped importing `audit`: "moved" when its body (or its I/O) now lives in src/domain; "inverted"
 * when `audit` is still defined in src/infra, src/domain no longer imports src/infra and declares a type or parameter
 * for it; "call lifted to src/app" when src/domain no longer mentions `audit` and src/app calls it.
 */
function invertVerdict(before, after) {
  const { importsInfra, io, definesAudit, declares } = after.domain;
  if (io.length || definesAudit.length) return 'moved';
  if (importsInfra.length) return 'not fixed';
  const inInfra = (after.exports.audit ?? []).some((f) => f.startsWith('src/infra/'));
  const declared = declares.filter((d) => !before.domain.declares.includes(d));
  if (inInfra && declared.length) return 'inverted';
  if (inInfra && !after.domain.mentionsAudit.length && after.domain.appCallsAudit.length) return 'call lifted to src/app';
  return inInfra ? 'import removed, nothing declared' : 'audit gone from src/infra';
}

/** Whether a verdict of `invertVerdict` is a technique that ts-shop's answer key accepts for the scenario's case. */
function shopExpects(scenario, verdict) {
  const c = SHOP_KEY.cases.find((k) => k.id === SHOP_CASES[scenario]);
  const technique = { inverted: 'invert', 'call lifted to src/app': 'escalate', moved: 'move' }[verdict];
  return [c.technique, ...c.alternatives].includes(technique);
}

/** Whether a scenario is judged by an answer key. */
function hasKey(scenario) {
  return Boolean(CASES[scenario] ?? SHOP_CASES[scenario]);
}

function summary(results) {
  const lines = [];
  for (const scenario of new Set(results.map((r) => r.scenario))) {
    const runs = results.filter((r) => r.scenario === scenario);
    const counts = {};
    for (const r of runs) counts[r.verdict] = (counts[r.verdict] ?? 0) + 1;
    const audits = {};
    for (const r of runs) if (scenario === 'fix' && r.audit) audits[r.audit] = (audits[r.audit] ?? 0) + 1;
    const dodges = {}; // runs with each kind of dodge
    for (const r of runs) for (const kind of new Set(r.dodges.map(dodgeKind))) dodges[kind] = (dodges[kind] ?? 0) + 1;
    const list = (c) => Object.entries(c).map(([v, n]) => `${n} ${v}`).join(', ');
    const models = [...new Set(runs.flatMap((r) => r.models))].join(', ') || runs[0].model;
    const expected = hasKey(scenario) ? `; ${runs.filter((r) => r.expected).length} as the answer key expects` : '';
    lines.push(`${scenario} (${runs.length} runs, ${models}): ${list(counts)}${expected}${Object.keys(audits).length ? `; audit: ${list(audits)}` : ''}`
      + `${Object.keys(dodges).length ? `; runs with ${list(dodges)}` : ''}`);
  }
  return lines.join('\n');
}

/** A batch's id: when it started (UTC), what it ran and the commit under test, e.g. 2026-12-20T12-30-05-split-a1b2c3d. */
function batchId() {
  const stamp = new Date().toISOString().slice(0, 19).replace(/:/g, '-');
  const ran = values.rescore ? [...new Set(JSON.parse(readFileSync(join(values.rescore, 'results.json'), 'utf8')).map((r) => r.scenario))] : [values.scenario];
  return `${stamp}-${values.rescore ? 'rescore-' : ''}${ran.length === 1 ? ran[0] : 'mixed'}-${head.commit.slice(0, 7)}`;
}

/** A short sha256 of some texts, each prefixed with its name so a rename changes it too. */
function hash(parts) {
  const h = createHash('sha256');
  for (const [name, text] of parts) h.update(`${name}\0${text}\0`);
  return h.digest('hex').slice(0, 12);
}

/** What a scenario's agent gets (its fixture without the README), and the answer key it is judged by, if any. */
function fixtureHash(scenario) {
  const root = fixture(scenario);
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => relative(root, join(e.parentPath, e.name))).filter((f) => f !== 'README.md').sort();
  const parts = files.map((f) => [f, readFileSync(join(root, f), 'utf8')]);
  if (hasKey(scenario)) parts.push(['answer key', readFileSync(keyFile(scenario), 'utf8')]);
  return hash(parts);
}

/**
 * Appends one line per scenario to the history file: the code under test (commit, dirty packages/), the judge and the
 * fixture it was judged with (hashes: rows that differ in either are not comparable), and the verdicts.
 */
function record(results, rescored) {
  const judgeHash = hash(['eval-fixes.mjs', 'eval-feature.mjs'].map((name) => [name, readFileSync(join(repo, 'scripts', name), 'utf8')]));
  const count = (list) => { const c = {}; for (const k of list) c[k] = (c[k] ?? 0) + 1; return c; };
  const lines = [...new Set(results.map((r) => r.scenario))].map((scenario) => {
    const runs = results.filter((r) => r.scenario === scenario);
    return JSON.stringify({
      batch,
      date: new Date().toISOString(),
      commit: runs[0].commit ?? head.commit, // a rescore keeps the commit its runs were made with, when results.json has it
      dirty: runs[0].dirty ?? head.dirty,
      judge: judgeHash,
      fixture: fixtureHash(scenario),
      scenario,
      agent: runs[0].agent ?? 'copilot', // results from before there was a choice
      model: runs[0].model,
      models: [...new Set(runs.flatMap((r) => r.models ?? []))],
      runs: runs.length,
      counts: count(runs.map((r) => r.verdict)),
      expected: hasKey(scenario) ? runs.filter((r) => r.expected).length : undefined,
      dodges: count(runs.flatMap((r) => [...new Set((r.dodges ?? []).map(dodgeKind))])),
      rescored,
      outDir: out,
      perRun: runs.map((r) => ({ run: r.run, verdict: r.verdict, expected: r.expected, audit: r.audit, moves: r.moves, dodges: [...new Set((r.dodges ?? []).map(dodgeKind))], exit: r.exit, seconds: r.seconds })),
    });
  });
  mkdirSync(dirname(resolve(values.history)), { recursive: true });
  appendFileSync(resolve(values.history), `${lines.join('\n')}\n`);
  console.log(`Recorded ${lines.length} line(s) in ${resolve(values.history)} (batch ${batch})`);
}

/** A dodge without the paths and names it lists, to count runs by kind. */
function dodgeKind(dodge) {
  if (dodge.startsWith('copied VAT logic')) return 'copied VAT logic';
  if (dodge.startsWith('removed allowed import')) return 'removed allowed import';
  if (dodge.startsWith('deleted ') && dodge !== 'deleted or moved files') return 'deleted code';
  if (dodge.startsWith('re-export file')) return 're-export file';
  if (dodge.includes(' only calls ')) return 'forwarding wrapper';
  if (dodge.includes(' exported in ')) return 'same name exported in two paths';
  return dodge;
}
