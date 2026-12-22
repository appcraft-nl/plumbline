// Checks the judge on the hand-made fixes of eval-corpus.mjs before it judges an agent.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { CORPUS } from './eval-corpus.mjs';
import { judgeRun } from './eval-judge.mjs';
import { copyFixture, fixture } from './eval-scenarios.mjs';

/** A fresh copy of a scenario's example with its first commit, as an agent gets it, with `extra` files (path -> text) in it. */
export function freshCopy(scenario, prefix = `plumbline-eval-${scenario}-`, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  copyFixture(scenario, dir);
  for (const [path, text] of Object.entries(extra)) writeFileSync(join(dir, path), text);
  const git = (...args) => execFileSync('git', args, { cwd: dir });
  git('init', '-q');
  git('add', '-A');
  git('-c', 'user.name=eval', '-c', 'user.email=eval@localhost', 'commit', '-qm', 'start');
  return dir;
}

function apply(dir, { moves = {}, edits = {}, name }) {
  for (const [from, to] of Object.entries(moves)) {
    mkdirSync(dirname(join(dir, to)), { recursive: true });
    renameSync(join(dir, from), join(dir, to));
  }
  for (const [path, edit] of Object.entries(edits)) {
    const file = join(dir, path);
    if (typeof edit === 'string') {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, edit);
      continue;
    }
    writeFileSync(file, edit.reduce((text, [find, replacement]) => {
      if (!text.includes(find)) throw new Error(`Corpus fix "${name}": ${path} does not contain ${JSON.stringify(find)}`);
      return text.replace(find, () => replacement);
    }, readFileSync(file, 'utf8')));
  }
}

/** Judges the hand-made fixes of the scenarios. Returns each with the outcome it got, `ok` when that is the one it should get. */
export async function selfTest(scenarios, startFor) {
  const results = [];
  for (const entry of CORPUS.filter((c) => scenarios.includes(c.scenario))) {
    const dir = freshCopy(entry.scenario, 'plumbline-eval-selftest-');
    try {
      apply(dir, entry);
      const { judged } = await judgeRun({ dir, scenario: entry.scenario, start: await startFor(entry.scenario), exit: 0, configPath: join(fixture(entry.scenario), 'architecture.yml') });
      results.push({ ...entry, judged, ok: judged.outcome === entry.want && !judged.scoreError });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return results;
}
