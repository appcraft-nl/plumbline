# Plan: tell introduced from existing violations by the branch, not the last commit

Delete this file when every phase is done. Each phase starts with failing tests.

## The issue
- `gitChanges` (packages/cli/src/git.ts) compares the work tree with the last commit (`git diff HEAD`, plus files Git
  does not track). Only lines added since HEAD make a violation `introduced`; everything else is `existing`.
- An agent that commits halfway through a task turns the violations it added before that commit into `existing`.
  The same goes for every commit on a feature branch before the current one.
- `originAdvice`, the hook, the `check_rules` tool description and the skill tell agents to report `existing`
  violations and never fix them unasked. So violations a branch added can stay in the code, with the agent told to
  leave them, and `plumbline check` text and json say the same.
- What "existing" should mean: there before this piece of work started, which for a branch is where it split off the
  default branch, not the last commit.

## Phase 1: compare with the branch's starting point (cli/git.ts)
- [ ] Base = merge base of HEAD and the default branch: `origin/HEAD` if set, else `main`, else `master`
  (`git merge-base HEAD <ref>`). On the default branch itself, or without any of those refs, fall back to HEAD.
- [ ] Changes = `git diff <base>` (work tree against the base, so committed and uncommitted lines both count) plus
  untracked files. Keep the `-U0` hunk parsing, prefixes and `--relative` as they are.
- [ ] Tests (origin.test.ts): a violation committed on a feature branch is `introduced`; one from the default branch's
  history is `existing`; on the default branch with no upstream, behaviour is as today.

## Phase 2: let the user choose the base (cli, mcp, hook)
- [ ] `plumbline check --base <ref>`, `plumbline mcp --base <ref>` and `plumbline hook --base <ref>`; `--base HEAD`
  gives today's behaviour. An unknown ref is an error, not a silent fallback.
- [ ] Say which base was used: `base` in `check --json` and `check_rules`, and in the advice text
  ("there at <ref>" instead of "there at the last commit").
- [ ] README (hook and check sections), skill `SKILL.md` and `check.md`: what `introduced` and `existing` are
  measured against, and how to change it.

## Phase 3: check the eval still means what it says (scripts/eval-fixes.mjs)
- [ ] The eval commits the example once on a fresh repo, so the merge base is that commit: results should not change.
  Re-run `--scenario feature --runs 3` to confirm.
