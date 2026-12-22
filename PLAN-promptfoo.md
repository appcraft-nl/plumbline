# Plan: run the fix eval through Promptfoo

Delete this file when every phase is done.

**Recommendation:** adopt Promptfoo as runner and viewer only. Our judge, answer keys, agent launchers and `evals/history.jsonl` stay. Phase 1 is worth doing even without Promptfoo; stop after phase 2 if the pilot disappoints.

## What I found
- It fits: a spike with Promptfoo 0.128.0 and a fake provider (no model calls) ran two arms with `--repeat 2`, passed run metadata to a custom assertion, and reported named scores, cost and tokens per arm.
- It adds arms side by side, concurrency, `--resume`, retrying errors only, cost and tokens, and a results UI. It does not replace our comparison across commits.
- Correction to Codex: the eval does not test the skill today. `eval-agents.mjs` switches skills off, so a "current skill" arm needs new setup code. There is no Gemini launcher either.
- Keep our own launchers instead of Promptfoo's Claude and Codex providers: they isolate your settings, put the right `plumbline` on the PATH, and cover Copilot.
- Installing it takes 670 MB and needs Node 22.22.2+ or 24.15+, stricter than this repo. So it gets its own `evals/package.json` and lockfile outside the pnpm workspace, pinned to an exact version.

## Phase 1: split the harness (no Promptfoo yet)
- [ ] Wait for the Haiku batch that is running now, and commit its history lines first.
- [x] Split `scripts/eval-fixes.mjs`: `eval-scenarios.mjs` (prompts, fixtures, keys), `eval-judge.mjs` (score and judge), `eval-record.mjs` (hashes, history). The CLI and its flags stay the same.
  - Done without changing a verdict. The judge was then rewritten to score outcomes (see `evals/README.md`), which did change some.
- [ ] Hash prompt and judge separately. History lines gain `prompt` and `variant`; `eval-history.mjs` groups by judge, fixture and prompt, and still reads old lines.
- [ ] Make `runAgent` async (`spawnSync` blocks parallel runs) and read tokens and cost from transcripts; leave them empty where a CLI does not report them.
- [ ] Failing tests first: a prompt edit keeps the judge hash; old history lines still load. Then rescore the saved runs and check that no verdict changes.

## Phase 2: pilot
- [ ] `evals/promptfoo/provider.mjs`: copy the fixture, run the agent, save diff and transcript under `evals/runs/`, return the folder, cost and tokens. A crash or timeout is an error, not a wrong fix.
- [ ] `evals/promptfoo/judge.mjs`: call `eval-judge.mjs` and return its outcome, with a named score per check. Unsure is neither a pass nor a fail.
- [ ] `promptfooconfig.yaml`: one test per scenario; each arm sets agent, model, variant and the Plumbline checkout to use. A worktree path gives "before" and "after" in one run, scored by one judge.
- [ ] Always pass `--no-cache --no-share`, and turn telemetry off. Failed cases exit with code 100, so the wrapper script must not treat that as a crash.
- [ ] A step after the run writes the results to `history.jsonl` in the existing format.
- [ ] Pilot: Haiku, `demote` and `escalate`, before and after, 5 repeats (20 runs, roughly $0.01 each going by one saved transcript).
- [ ] **Gate:** continue only if rescoring gives the same verdicts and the results view beats `eval-history.mjs` for reading a comparison.

## Phase 3: variants
- [ ] Arms: no Plumbline (no MCP server, no command, prompt does not name it), MCP and CLI only (today's setup), plus the current skill, plus a concise skill.
- [ ] Install the skill inside the fixture copy, leave it out of the diff and score, and check in the transcript that the agent loaded it.
- [ ] Run the full matrix on one model first, 10 repeats, then add Sonnet and Codex. I'll give you the run count and cost before each batch.

## Phase 4: finish
- [ ] Document it in `evals/README.md`, and remove the run loop from `eval-fixes.mjs` if nothing uses it. `--rescore` stays.
- Not planned: CI runs, Promptfoo's cloud sharing, model-graded scoring, Gemini.

## For you to decide
- Is phase 3's skill comparison the main goal? If you only want before and after per commit, phase 1 plus a parallel runner is enough and Promptfoo is not needed.
