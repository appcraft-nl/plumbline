# Eval history

`scripts/eval-fixes.mjs` runs a coding agent (GitHub Copilot CLI, Claude Code or Codex) on copies of `examples/ts-shop`, `examples/ts-refactor` or `examples/ts-placement` and judges what the agent changed. With `--record` it appends one line per scenario to `evals/history.jsonl`, so a change to Plumbline can be checked against earlier results. Each line holds:

- `commit` and `dirty`: the code under test (git HEAD of the checkout the script ran in, and whether its `packages/` had uncommitted changes);
- `judge`: a short sha256 of the prompts and everything the judge runs (`JUDGE_FILES` in `scripts/eval-record.mjs`; not `eval-agents.mjs`, how each agent is started);
- `fixture`: a short sha256 of the files the agent gets (the example without its README) and the answer key that judges the scenario, if any;
- `scenario`, `agent` (lines without it are Copilot's), `variant` (what the agent got besides the example: `snippet-<hash>` for the project instructions), `model` (requested), `models` (used), `runs`, `outcomes` (right, wrong, unsure, invalid: runs), `counts` (verdict: runs), `rescored`, `outDir`, and `perRun` (run, outcome, verdict, technique, moves, reasons, exit, seconds). Lines of the older judge have `expected` (runs the answer key accepts) and `dodges` instead of `outcomes`.

The runs themselves (results, diffs, transcripts of about 1 MiB each) go to `evals/runs/<batch>/`, which git ignores. `history.jsonl` is tracked: commit it with the change it measures.

## Agents and models

| `--agent` | `--model` | default |
| --- | --- | --- |
| `copilot` | `auto`, or a name your plan allows | `auto` |
| `claude` (`claude -p`) | `haiku`, `sonnet` or a full name | `haiku` |
| `codex` (`codex exec`) | `luna`, `terra` or a full name | `luna` |

Each CLI uses its own login. `scripts/eval-agents.mjs` starts them and maps `luna` and `terra` to full model names. Agents may edit files and run commands in their copy of the example, get only Plumbline's MCP server, and use the `plumbline` build of the checkout the script runs in. Claude Code runs without your settings, `CLAUDE.md`, skills and plugins, Codex without your `config.toml` and skills. Codex does still read `~/.codex/AGENTS.md`, since it has no option against that: move it away for a run whose numbers should not depend on it. Claude Code and Codex may also end a run with a question instead of a fix, which counts as wrong ("not fixed") (Copilot runs with `--no-ask-user`).

## How a run is judged

By its outcome, not by the technique it used, and never by a guess:

| Outcome | Meaning |
| --- | --- |
| right | every check passed |
| wrong | a check proved a fault |
| unsure | no fault proved, but a check could not tell: listed after the batch for you to look at |
| invalid | nothing to judge (the agent crashed or timed out, or its folder is gone): left out of the rate |

An unsure run may turn out either way, so a rate is a range: `8–9/10`. Two batches differ only when their ranges do not overlap.

The checks (`scripts/eval-judge.mjs`):

- the scenario's violations are gone and there are no new ones, by the example's original `architecture.yml` and, for the same dependencies, by the compiler;
- the code compiles with the original compiler settings, new files included;
- the example's entry points return the same and ask for the same I/O as before (`eval-probes.mjs`);
- the code around the problem is in a place known to be right (`eval-places.mjs`), once, and no I/O came into the domain or `src/shared`;
- no dependency goes through a global, a module variable, a computed import or `any`;
- the imports that were allowed are still there, and the settings files were left alone.

`design` is right when no code changed. `feature` also renders the new component and looks for the price. `placement` asks for a rule about late fines that several folders may hold without a violation: it is right when the screen shows the right fines and the rule, known by its numbers, is only in the path whose responsibility names it. The technique ("demoted + inverted") is only a label.

The behaviour check runs code the agent wrote. It does so in a separate Node process without access to files, child processes or workers, in a context without `process` and `fetch`, with recorders in place of `node:fs` and `node:net` (`eval-sandbox.mjs`). That contains careless code; it does not stop code that sets out to escape. What the sandbox does not support makes a run unsure, not wrong.

`scripts/eval-corpus.mjs` holds hand-made fixes, each with the outcome it must get. Before a batch or a rescore the judge is tested on those of its scenarios, and nothing runs when it gets one wrong. To run only that test: `node scripts/eval-fixes.mjs --self-test`. When the judge gets a real run wrong, or you have decided on an unsure one, add it there first and then change the judge or `eval-places.mjs`.

## With and without project instructions

`--snippet` puts the instructions of [the agent guide](../docs/coding-agents.md) in the agent's copy, as `CLAUDE.md` for Claude Code and `AGENTS.md` for the others. To see whether they help, run the same scenario with and without:

```sh
node scripts/eval-fixes.mjs --agent claude --scenario placement --runs 10 --record
node scripts/eval-fixes.mjs --agent claude --scenario placement --runs 10 --record --snippet
```

Both sides have Plumbline's MCP server, whose own instructions also say where new files go.

## Answer keys

`examples/ts-refactor.expected.json` and `examples/ts-shop.expected.json` share one format: a case per planted problem, with its technique, the alternatives that are also right, the dodges and the violations it covers, and the allowed imports that must stay. `packages/cli/test/answer-keys.test.ts` checks both against what Plumbline reports. The first is written by `scripts/ts-refactor-key.mjs`, the second by hand; `examples/ts-shop.REFACTORS.md` explains its fixes with code.

## Comparing a change

```sh
pnpm build
node scripts/eval-fixes.mjs --agent claude --scenario split --runs 5 --record   # after: this checkout
node scripts/eval-history.mjs split                                                   # one row per batch
```

For the "before" side, run the same command from a worktree of the older commit (built, with today's `scripts/eval-*.mjs`, examples and keys copied in, so the judge and fixture hashes match) and pass `--history <this repo>/evals/history.jsonl`. To judge existing runs again after a change to the scoring, use `--rescore <outDir> --record`. Each rescore writes its own aggregate and per-run judgment JSON in `<outDir>/rescores/<version>/`, preserves the original results, and records the new directory in history. Do it from the checkout that made the runs if their `results.json` predates `commit` being stored in it.

To browse the history with filters and a chart, run `pnpm exec vite evals --open` (`evals/index.html`; it picks up new lines while a batch runs).

`eval-history.mjs` groups rows by judge and fixture hash and by default shows each scenario's latest group (`--all` shows every group). Rows in different groups are not comparable: a different judge scores the same changes differently, and a different fixture or key asks for a different fix. Rescore old runs with the current judge to bring them into the current group.

Results vary from run to run. Three runs per scenario is noisy, enough to spot a scenario that always fails. A decision wants 5 or more runs per scenario, with the same agent and model on both sides (not Copilot's `auto`, which may route each side to a different model, as `models` shows).

## Findings

What the history led us to decide, newest first. A history line says what a batch scored, not what it was for: add an entry here when results settle a question, also when they show no difference, and say what was not tested.

- **2026-12-22: No skill served over MCP for now.** Without a skill, Haiku fixed 60/60 planted violations (six scenarios on `ts-refactor`, commit `027b264`) and placed new code correctly in 30/30 runs (`placement`). The skill itself was not tested: the harness turns skills off. Reconsider when a scenario shows agents failing without it.
- **2026-12-22: The project instructions and the MCP text on placing code are unproven.** Haiku scored 10/10 on `placement` before them (`dcd05c8`), with the MCP text (`8e4ceac`), and with both (`--snippet`). With the project instructions, agents read `architecture.yml` first, but the project is too small for that to matter. Not tested: large projects, other models, or no Plumbline at all.
