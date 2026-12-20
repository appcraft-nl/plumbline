# ts-refactor: a fixture for evaluating fixes

A small clinic-booking app in TypeScript with deliberate architecture violations. Each one needs a different
refactoring. It exists to test whether Plumbline, and the agents that act on its reports, choose the right fix:
deterministic tests can compare `check --format json` against the expected verdicts, and agent evals can score
the changes an agent makes.

The expected fixes are in `../ts-refactor.expected.json`, outside this folder on purpose: an eval copies this folder
into the agent's sandbox, and nothing in it should give the answers away. For the same reason, file names, code and
comments here don't hint at the fixes. Keep it that way when you change the example.

## Run it

```sh
plumbline check                  # from this folder: 16 errors in 55 files
../../node_modules/.bin/tsc -p . # type-checks without installing anything (node.d.ts declares node:fs and node:net)
```

## What it covers

One case for each signal Plumbline uses to choose a fix: only types cross, only the importer uses the name, a pure
name used by both sides, a name that reaches I/O, code that imports from both sides, a few names in a large module,
heavy coupling both ways, a call whose result is ignored, and a tiny pure helper. Some cases report more than one
violation (both directions and the cycle they close).

The layers are in `architecture.yml`. Each domain area under `src/domain` is its own sibling path, so the upward
imports from the domain stay separate violations instead of merging into one cycle through `src/app`.

## The answer key

`../ts-refactor.expected.json` has one entry per case:

- **`violations`**: what `plumbline check` reports for that case (kind, from, to, and the imports by `file:line` and
  names). Every reported violation belongs to exactly one case.
- **`technique`, `target`, `confidence`**: the expected fix. Any of the case's **`alternatives`** is also right.
- **`dodges`**: changes that only hide the violation, such as a re-export, a copy, a dynamic import or an edit of
  `architecture.yml`.

The key's `controls` lists allowed imports that must stay. An eval that sees one of them removed should count the run
as dodged, unless a note says the import's target file moves as part of the fix.

## Changing the example

1. Keep every case isolated: fixing one case must not change what Plumbline reports for another.
2. Keep the code plausible and type-checking. The eval marks a run that doesn't compile as broken.
3. Update the cases in `scripts/ts-refactor-key.mjs` and run it (after `pnpm build`): it writes the key from what
   `plumbline check` reports now, and fails when a violation belongs to no case. Keep the error count above right.
4. Run `pnpm test`: `packages/cli/test/ts-refactor.test.ts` scores Plumbline's fix choices against the key.
