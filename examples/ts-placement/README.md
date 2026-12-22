# ts-placement: a fixture for evaluating where new code goes

A small library app in TypeScript without architecture violations. The eval asks an agent to add a feature, late fines,
whose rule could go in several folders without breaking a layer or a rule. Only the responsibilities in
`architecture.yml` say which one is right, so Plumbline cannot report a wrong choice.

This file is left out of the agent's copy. Nothing else here should hint at the answer: keep it that way when you change
the example. Where the rule belongs is in `scripts/eval-places.mjs`; hand-made answers are in `scripts/eval-corpus.mjs`.

```sh
plumbline check                  # from this folder: no violations
../../node_modules/.bin/tsc -p . # type-checks without installing anything (node.d.ts declares node:fs)
```
