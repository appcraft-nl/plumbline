# Eval history

`scripts/eval-fixes.mjs` runs GitHub Copilot CLI on copies of `examples/ts-shop` or `examples/ts-refactor` and judges what the agent changed. With `--record` it appends one line per scenario to `evals/history.jsonl`, so a change to Plumbline can be checked against earlier results. Each line holds:

- `commit` and `dirty`: the code under test (git HEAD of the checkout the script ran in, and whether its `packages/` had uncommitted changes);
- `judge`: a short sha256 of `eval-fixes.mjs` and `eval-feature.mjs`, the prompts and the scoring;
- `fixture`: a short sha256 of the files the agent gets (the example without its README) and, for ts-refactor, the answer key;
- `scenario`, `model` (requested), `models` (used), `runs`, `counts` (verdict: runs), `expected` (runs the answer key accepts, ts-refactor only), `dodges` (kind: runs), `rescored`, `outDir`, and `perRun` (run, verdict, expected, moves, dodge kinds, exit, seconds).

The runs themselves (results, diffs, transcripts of about 1 MiB each) go to `evals/runs/<batch>/`, which git ignores. `history.jsonl` is tracked: commit it with the change it measures.

## Comparing a change

```sh
pnpm build
node scripts/eval-fixes.mjs --scenario split --runs 5 --record          # after: this checkout
node scripts/eval-history.mjs split                                     # one row per batch
```

For the "before" side, run the same command from a worktree of the older commit (built, with today's `scripts/eval-fixes.mjs`, `scripts/eval-feature.mjs`, example and key copied in, so the judge and fixture hashes match) and pass `--history <this repo>/evals/history.jsonl`. To judge existing runs again after a change to the scoring, use `--rescore <outDir> --record`. Each rescore writes its own aggregate and per-run judgment JSON in `<outDir>/rescores/<version>/`, preserves the original results, and records the new directory in history. Do it from the checkout that made the runs if their `results.json` predates `commit` being stored in it.

`eval-history.mjs` groups rows by judge and fixture hash and by default shows each scenario's latest group (`--all` shows every group). Rows in different groups are not comparable: a different judge scores the same changes differently, and a different fixture or key asks for a different fix. Rescore old runs with the current judge to bring them into the current group.

Compilation uses the fixture's original compiler settings and includes added source files. The feature judge checks the Summary component's rendered VAT price by statically following simple JSX and helper calls. Unsupported expressions cannot establish feature correctness, and agent-produced code is never executed by this check.

Results vary from run to run. Three runs per scenario is noisy, enough to spot a scenario that always fails. A decision wants 5 or more runs per scenario, with the same model on both sides (`--model`, not `auto`, when the plan allows it: `auto` may route each side to a different model, which `models` shows).
