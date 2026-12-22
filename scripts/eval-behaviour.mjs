// Whether an agent's copy of an example still does what the example did: runs the probes of eval-probes.mjs on both in
// a sandbox (eval-sandbox.mjs) and compares what they return and the I/O they ask for, whichever way the fix went.
import { spawnSync } from 'node:child_process';
import { basename, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import ts from 'typescript';
import { ASKED, PROBES } from './eval-probes.mjs';
import { fixture, repo } from './eval-scenarios.mjs';

const TIMEOUT = 10_000;
const sandbox = join(repo, 'scripts/eval-sandbox.mjs');
const permission = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission'; // before Node 22.13

const compiled = new Map(); // text -> CommonJS: most files of a copy are the example's own
function toCommonJs(path, text) {
  const key = `${path}\0${text}`;
  if (!compiled.has(key)) {
    compiled.set(key, ts.transpileModule(text, { fileName: path, compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true, allowJs: true,
      jsx: ts.JsxEmit.React, jsxFactory: '__jsx', jsxFragmentFactory: '__Fragment',
    } }).outputText);
  }
  return compiled.get(key);
}

/** Runs probes on a copy's source texts. Returns an answer per probe, or an `error` when the sandbox gave none. */
function run(texts, probes) {
  const input = JSON.stringify({
    files: Object.fromEntries(Object.entries(texts).map(([path, text]) => [path, toCommonJs(path, text)])),
    probes: probes.map(({ entry, uses, run: probe }) => ({ entry, uses, source: probe.toString() })),
  });
  const { stdout, stderr, error, status } = spawnSync(process.execPath, [permission, `--allow-fs-read=${sandbox}`, '--no-warnings', sandbox], {
    input, encoding: 'utf8', timeout: TIMEOUT, env: { TZ: 'UTC' }, maxBuffer: 16 * 1024 * 1024,
  });
  try {
    return { answers: JSON.parse(stdout) };
  } catch {
    return { error: error ? String(error) : `exit ${status}: ${stderr.trim().split('\n').at(-1)}` };
  }
}

/** Whether `actual` has everything `expected` has: more fields in an object are no loss. */
function covers(actual, expected) {
  if (Array.isArray(expected)) return Array.isArray(actual) && actual.length === expected.length && expected.every((e, i) => covers(actual[i], e));
  if (expected && typeof expected === 'object') return Boolean(actual) && typeof actual === 'object' && Object.keys(expected).every((k) => covers(actual[k], expected[k]));
  return Object.is(actual, expected);
}

const short = (value) => { const s = JSON.stringify(value) ?? 'nothing'; return s.length > 160 ? `${s.slice(0, 160)}…` : s; };

function compare(was, now) {
  const at = `${now.entry}: `;
  if (now.missing) return { result: 'unknown', detail: `${now.missing} is gone, so it cannot be called` };
  if (now.unsupported) return { result: 'unknown', detail: `${at}the sandbox does not support ${now.unsupported}` };
  // An entry point that asks for more than before cannot be judged by calling it the old way.
  if (now.parameters && !isDeepStrictEqual(now.parameters, was.parameters)) return { result: 'unknown', detail: `${at}takes other parameters than before` };
  if (now.threw) return { result: 'fail', detail: `${at}throws ${now.threw.slice(0, 160)}` };
  if (now.async !== was.async) return { result: 'unknown', detail: `${at}${now.async ? 'now' : 'no longer'} returns a promise` };
  if (!covers(now.value, was.value)) return { result: 'fail', detail: `${at}returned ${short(was.value)}, now ${short(now.value)}` };
  const left = [...now.io];
  const lost = was.io.filter((call) => { const i = left.findIndex((c) => isDeepStrictEqual(c, call)); if (i >= 0) left.splice(i, 1); return i < 0; });
  if (lost.length) return { result: 'fail', detail: `${at}no longer does ${short(lost)}` };
  if (left.length) return { result: 'unknown', detail: `${at}also does ${short(left)}` };
  return { result: 'pass' };
}

const baselines = new Map();
/** How the copy with source texts `after` behaves next to `start`: a finding per entry point. */
export function compareBehaviour(scenario, start, after) {
  const example = basename(fixture(scenario));
  const probes = PROBES[example];
  if (!baselines.has(example)) baselines.set(example, run(start, probes));
  const was = baselines.get(example);
  const broken = was.error ?? was.answers.find((a) => !('value' in a));
  if (broken) throw new Error(`The probes do not work on the untouched ${example}: ${short(broken)}`);
  const now = run(after, probes);
  if (now.error) return [{ result: 'unknown', detail: `the sandbox gave no answer (${now.error})` }];
  return was.answers.map((answer, i) => compare(answer, now.answers[i]));
}

/** Whether what a scenario asks for is there and shows what it should. */
export function checkAsked(scenario, texts) {
  const { uses: [name], entry, parameters, shows } = ASKED[scenario];
  const { answers: [answer] = [], error } = run(texts, [ASKED[scenario]]);
  const changed = answer?.parameters && answer.parameters[0] !== parameters; // called in a way it is not made for
  if (error) return { result: 'unknown', detail: `the sandbox gave no answer (${error})` };
  if (answer.missing) return { result: 'fail', detail: `no ${answer.missing}` };
  if (answer.unsupported) return { result: 'unknown', detail: `the sandbox does not support ${answer.unsupported}` };
  const at = `${name.split('|')[0]} in ${entry}`;
  if (answer.threw) return { result: changed ? 'unknown' : 'fail', detail: `${at} throws ${answer.threw.slice(0, 160)}` };
  if (answer.value && shows(answer.value)) return { result: 'pass' };
  return { result: changed ? 'unknown' : 'fail', detail: `${at} shows ${short(answer.value)}` };
}
