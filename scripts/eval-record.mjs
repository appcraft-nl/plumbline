// Sums up the results of scripts/eval-fixes.mjs and appends them to the history file (see evals/README.md).
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { rate, tally } from './eval-outcomes.mjs';
import { caseOf, fixture, fixtureFiles, keyFile, repo } from './eval-scenarios.mjs';

/** What decides an outcome: the prompts and all the judge runs. Rows with another hash of these are not comparable. */
export const JUDGE_FILES = ['scenarios', 'judge', 'places', 'snapshot', 'technique', 'behaviour', 'probes', 'sandbox'].map((name) => `eval-${name}.mjs`);

/** A line per scenario, then every run that a person should look at. */
export function summary(results) {
  const lines = [...new Set(results.map((r) => r.scenario))].map((scenario) => {
    const runs = results.filter((r) => r.scenario === scenario);
    const outcomes = tally(runs.map((r) => r.outcome));
    const models = [...new Set(runs.flatMap((r) => r.models))].join(', ') || runs[0].model;
    const verdicts = Object.entries(tally(runs.map((r) => r.verdict))).map(([v, n]) => `${n} ${v}`).join(', ');
    return `${scenario} (${models}): ${rate(outcomes)} right${outcomes.invalid ? `, ${outcomes.invalid} not judged` : ''}; ${verdicts}`;
  });
  const unsure = results.filter((r) => r.outcome === 'unsure');
  if (unsure.length) lines.push('', 'Unsure, look at these:', ...unsure.map((r) => `  ${r.scenario}-${r.run} in ${r.dir}: ${r.reasons.map((x) => x.detail).join('; ')}`));
  return lines.join('\n');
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
  const parts = fixtureFiles(root).map((f) => [f, readFileSync(join(root, f), 'utf8')]);
  if (caseOf(scenario)) parts.push(['answer key', readFileSync(keyFile(scenario), 'utf8')]);
  return hash(parts);
}

/**
 * Appends one line per scenario to the history file: the code under test (commit, dirty packages/), the judge and the
 * fixture it was judged with (hashes: rows that differ in either are not comparable), and the verdicts.
 */
export function record(results, { batch, head, rescored, outDir, history }) {
  const judgeHash = hash(JUDGE_FILES.map((name) => [name, readFileSync(join(repo, 'scripts', name), 'utf8')]));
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
      ...(runs[0].variant ? { variant: runs[0].variant } : {}),
      model: runs[0].model,
      models: [...new Set(runs.flatMap((r) => r.models ?? []))],
      runs: runs.length,
      outcomes: tally(runs.map((r) => r.outcome)),
      counts: tally(runs.map((r) => r.verdict)),
      rescored,
      outDir,
      perRun: runs.map(({ run, outcome, verdict, technique, moves, reasons, exit, seconds }) => ({ run, outcome, verdict, technique, moves, reasons, exit, seconds })),
    });
  });
  mkdirSync(dirname(history), { recursive: true });
  appendFileSync(history, `${lines.join('\n')}\n`);
  console.log(`Recorded ${lines.length} line(s) in ${history} (batch ${batch})`);
}
