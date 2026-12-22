#!/usr/bin/env node
// The eval results that `node scripts/eval-fixes.mjs --record` kept in evals/history.jsonl, one row per batch and
// scenario, to see whether a change did better than the commits before it (see evals/README.md).
//
//   node scripts/eval-history.mjs [scenario] [--all] [--history <file>]
//
// Rows are grouped by the judge (the prompts and what eval-judge.mjs runs) and fixture (example and answer key) they were
// scored with: rows in different groups are not comparable. By default each scenario shows only the group of its latest row; --all shows
// every group.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { rate } from './eval-outcomes.mjs';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    all: { type: 'boolean', default: false },
    history: { type: 'string', default: join(repo, 'evals/history.jsonl') },
  },
});
if (!existsSync(values.history)) {
  console.log(`No history yet at ${values.history}: run eval-fixes.mjs with --record.`);
  process.exit(0);
}
const lines = readFileSync(values.history, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  .filter((l) => !positionals[0] || l.scenario === positionals[0])
  .sort((a, b) => a.date.localeCompare(b.date));
if (!lines.length) console.log(`No history for ${positionals[0]}.`);

for (const scenario of [...new Set(lines.map((l) => l.scenario))]) {
  const rows = lines.filter((l) => l.scenario === scenario);
  const group = (l) => `judge ${l.judge}, fixture ${l.fixture}`;
  const groups = [...new Set(rows.map(group))];
  const shown = values.all ? groups : [group(rows.at(-1))];
  console.log(`== ${scenario}${groups.length > 1 ? ` (${groups.length} groups of judge and fixture${values.all ? '' : ', showing the latest; --all for every one'}; rows in different groups are not comparable)` : ''}`);
  for (const g of shown) {
    console.log(`-- ${g}`);
    table(rows.filter((l) => group(l) === g).map((l) => [
      l.date.slice(0, 16).replace('T', ' '),
      `${l.commit.slice(0, 7)}${l.dirty ? '*' : ''}`,
      l.rescored ? 'rescore' : 'run',
      l.agent ?? 'copilot',
      l.models.join(', ') || l.model,
      l.variant ?? '-',
      String(l.runs),
      l.outcomes ? rate(l.outcomes) : l.expected === undefined ? '-' : `${l.expected}/${l.runs}`, // no outcomes: an older judge
      String(l.outcomes?.invalid ?? '-'),
      Object.entries(l.counts).map(([verdict, n]) => `${n} ${verdict}`).join(', '),
    ]));
  }
  console.log('');
}
console.log('* packages/ had uncommitted changes. 3 runs a scenario is noisy: compare 5 or more, with the same agent and model.');
console.log('A range (8–9/10) has unsure runs in it: two batches differ only when their ranges do not overlap.');

/** Prints rows as columns padded to their widest cell, under a header. */
function table(rows) {
  const all = [['date (UTC)', 'commit', 'kind', 'agent', 'models', 'variant', 'runs', 'right', 'not judged', 'verdicts'], ...rows];
  const widths = all[0].map((_, i) => Math.max(...all.map((r) => r[i].length)));
  for (const r of all) console.log(r.map((cell, i) => (i === r.length - 1 ? cell : cell.padEnd(widths[i]))).join('  '));
}
