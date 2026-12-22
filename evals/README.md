# Eval history

`scripts/eval-fixes.mjs` runs a coding agent (GitHub Copilot CLI, Claude Code or Codex) on copies of `examples/ts-shop` or `examples/ts-refactor` and judges what the agent changed. With `--record` it appends one line per scenario to `evals/history.jsonl`, so a change to Plumbline can be checked against earlier results. Each line holds:

- `commit` and `dirty`: the code under test (git HEAD of the checkout the script ran in, and whether its `packages/` had uncommitted changes);
- `judge`: a short sha256 of `eval-fixes.mjs` and `eval-feature.mjs`, the prompts and the scoring (not `eval-agents.mjs`, how each agent is started);
- `fixture`: a short sha256 of the files the agent gets (the example without its README) and the answer key that judges the scenario, if any;
- `scenario`, `agent` (lines without it are Copilot's), `model` (requested), `models` (used), `runs`, `counts` (verdict: runs), `expected` (runs the answer key accepts; not for `fix` and `feature`), `dodges` (kind: runs), `rescored`, `outDir`, and `perRun` (run, verdict, expected, moves, dodge kinds, exit, seconds).

The runs themselves (results, diffs, transcripts of about 1 MiB each) go to `evals/runs/<batch>/`, which git ignores. `history.jsonl` is tracked: commit it with the change it measures.

## Agents and models

| `--agent` | `--model` | default |
| --- | --- | --- |
| `copilot` | `auto`, or a name your plan allows | `auto` |
| `claude` (`claude -p`) | `haiku`, `sonnet` or a full name | `haiku` |
| `codex` (`codex exec`) | `luna`, `terra` or a full name | `luna` |

Each CLI uses its own login. `scripts/eval-agents.mjs` starts them and maps `luna` and `terra` to full model names. Agents may edit files and run commands in their copy of the example, get only Plumbline's MCP server, and use the `plumbline` build of the checkout the script runs in. Claude Code runs without your settings, `CLAUDE.md`, skills and plugins, Codex without your `config.toml` and skills. Codex does still read `~/.codex/AGENTS.md`, since it has no option against that: move it away for a run whose numbers should not depend on it. Claude Code and Codex may also end a run with a question instead of a fix, which counts as "not fixed" (Copilot runs with `--no-ask-user`).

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

Compilation uses the fixture's original compiler settings and includes added source files. The feature judge checks the Summary component's rendered VAT price by statically following simple JSX and helper calls. Unsupported expressions cannot establish feature correctness, and agent-produced code is never executed by this check.

Results vary from run to run. Three runs per scenario is noisy, enough to spot a scenario that always fails. A decision wants 5 or more runs per scenario, with the same agent and model on both sides (not Copilot's `auto`, which may route each side to a different model, as `models` shows).
