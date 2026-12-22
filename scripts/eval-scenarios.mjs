// The scenarios of scripts/eval-fixes.mjs: the prompt each agent gets, the example it works on, and the case of that
// example's answer key it is about, if any.
import { cpSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const repo = dirname(dirname(fileURLToPath(import.meta.url)));

export const SCENARIOS = {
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
  // ts-placement: a new rule that several folders may hold without a violation; only the responsibilities say which.
  // The prompt names neither Plumbline nor the architecture: whether the agent looks is what the scenario is about.
  placement: 'Members pay a fine for a book they bring back late: €0.35 for each day it is late, but never more than €12.50 for '
    + 'one book. Juniors pay no fine. Show the fine of each late loan on the loans screen (src/ui/loans-screen.ts).',
};
/** Scenarios on examples/ts-refactor, and the case of its answer key each one is about. The others are on ts-shop, or ts-placement. */
const CASES = { escalate: 'escalate', types: 'move-types', demote: 'demote', split: 'split', event: 'event', design: 'design-decision' };
/** Scenarios on examples/ts-shop with a case in its answer key; `fix` covers it along with the example's other errors. */
const SHOP_CASES = { invert: 'invert', fix: 'invert' };
const example = (scenario) => (scenario === 'placement' ? 'ts-placement' : CASES[scenario] ? 'ts-refactor' : 'ts-shop');
export const keyFile = (scenario) => join(repo, `examples/${example(scenario)}.expected.json`);
export const fixture = (scenario) => join(repo, 'examples', example(scenario));
/**
 * The files of an example that agents get: not its README, which says that they are being evaluated, and not what tools
 * leave behind when someone works in the example (hidden files, `graft`, `node_modules`).
 */
export const fixtureFiles = (root) => readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name)))
  .filter((file) => file !== 'README.md' && !file.split(/[\\/]/).some((part) => part.startsWith('.') || part === 'graft' || part === 'node_modules')).sort();
export function copyFixture(scenario, dir) {
  for (const file of fixtureFiles(fixture(scenario))) cpSync(join(fixture(scenario), file), join(dir, file));
}

/** The case of the answer key a scenario is about, if any. */
export function caseOf(scenario) {
  const id = CASES[scenario] ?? SHOP_CASES[scenario];
  return id && JSON.parse(readFileSync(keyFile(scenario), 'utf8')).cases.find((c) => c.id === id);
}
