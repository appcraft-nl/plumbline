# Plan: pick one fix per violation from code signals, instead of "move if pure, otherwise invert"

Delete this file when every phase is done. Each phase starts with failing tests.

## The issue
- `moveOrInvert` (packages/core/src/rules.ts) gives every layer, rule and cycle violation the same conditional fix:
  "if X is pure, move it into Y; otherwise invert". The agent has to decide whether X is pure and where it belongs.
  Weaker models get that wrong or take the cheapest way out (see the `invert` scenario in scripts/eval-fixes.mjs).
- Plumbline already knows the edge to cut (`breakAt`), the names crossing it (`Edge.names`) and the layer order. It
  does not know a name's kind (type or value), who else uses it, or what it depends on itself. With those it can
  choose the technique and leave the agent to carry it out.
- Some techniques never come up today: escalation (move code that uses both sides into a module above them), split
  (a few names in a large module make the cycle), and "design decision" (heavy coupling both ways; ask a person).

## Decision order (as built; first match wins; one verdict per name crossing the dependency)
0. Heavy coupling both ways (5+ import statements each way), for the whole dependency: a design decision, no fix.
1. Only types or interfaces cross: move them down, to the importer or a path both may depend on.
2. Reaches I/O (Node built-ins such as `fs`/`net`, configured I/O packages, an `infra`-like folder): invert it.
3. Only the importer's side uses the name: move it into the importer.
4. Pure and used by both sides: demote it to a shared lower path.
5. Imports from both sides: escalate the importer's code that uses it into a layer above both.
6. A few names in a large module, with no edges to the rest of it: split the module.
7. Otherwise: say it is a design decision and give no fix. Never suggest a merge.

"A layer above both" and "a path both may depend on" skip layers that name only globs (`src/domain/*`); the layer
above also skips adapter layers (`infra`, `adapters`), since use cases and wiring don't belong there.

## Phase 1: the signals (core: parser, graph)
- [x] Record whether each imported name is a type or a value (`import type`, `type` specifiers, a declaration's kind).
  Check first whether type-only imports make edges today, and whether they should.
  - Found: they do make edges (the query matches every `import_statement`), and they should: a type is a design
    dependency, and moving it is the fix. `ImportRef.types`/`Edge.types` (TS plugin) and `FileFacts.types` (exports
    that are interfaces or type aliases). A class imported only with `import type` counts as a type (`typeOnly`).
- [x] Per name: the files that use it, and the imports of the file that declares it (one level down to begin with).
  - Added `usedInFile` (`FileFacts.localUses`): whether the declaring file uses the name itself, since moving a name
    its own file uses leaves that file importing it back. Without names (other languages, `import *` used whole) the
    file is the unit (`*`).
- [x] Reaches I/O: a name's file reaches I/O within N hops. The list of I/O packages is configurable, with a default.
  - N = 2 (`IO_HOPS`). `DEFAULT_IO_PACKAGES` in core/src/signals.ts; `io:` in architecture.yml adds to it (globs
    allowed). Type-only imports of a package don't count. An `infra`/`adapters` folder counts as weaker evidence
    (`byPath`).
- [x] Tests on small fixtures, one per signal. (packages/cli/test/signals.test.ts; `io:` in core/test/config.test.ts)

## Phase 2: the verdict (core/rules.ts)
- [x] `chooseFix(graph, config, edge)` returns a technique, its target path and a confidence (high, low or none),
  following the decision order above. `moveOrInvert` builds its text from that verdict.
  - In core/src/fix-choice.ts (signals in core/src/signals.ts); the texts stay in rules.ts (`describeChoice`).
  - The order as written would move `audit` (only the domain uses it, but it writes a file) into the domain. So I/O
    is checked right after types and before any value moves (rules 2 and 3 need pure code). Heavy coupling both ways
    (5+ import statements each way, `HEAVY_COUPLING`) is checked first, for the whole dependency.
  - A name its own file uses (`usedInFile`), or that other paths use, is demoted rather than moved, and so are types.
  - Escalate moves the importer's files that use the name up (the name can stay: it may import both); it is sure
    only when nothing else in the importer's path imports those files. Split needs the name's file and the files of
    its path it imports to be at most half of that path, with no I/O.
  - With several names on one dependency, each gets its own sentence; the violation's `technique` is the latest one
    in the order and its `confidence` the lowest.
  - Also used for sibling violations (move, demote or escalate fit them as well) and for each `breakAt` of a cycle.
    Without imports (`can_import` before an import exists) or a graph built by hand, the old conditional text stays.
  - `checkPair`'s fifth parameter is now an options object (`{ through, graph }`).
- [x] Violation json gets `technique` next to `fix`. A verdict with confidence none says "design decision" and asks.
  - Also `confidence`, in `check --json` and the MCP `check_rules`.
- [x] Add `import type` to the `avoid` lists if it does not make an edge (a type-only import that hides a value use).
  - Not added: type-only imports make edges (phase 1), so `import type` hides nothing from Plumbline, and the
    compiler refuses a value use through it.
- [x] Tests: one violation per rule of the decision order, and one that falls through to "design decision".
  (packages/cli/test/fix-choice.test.ts)

## Phase 3: the skill and the docs
- [x] check.md: begin the fix with the verdict's technique, and ask about a "design decision" instead of guessing.
  - Also one line in SKILL.md's workflow (step 4), since agents that fix rather than report read that, not check.md.
- [x] README: what the techniques are and when each is chosen.
  - A table next to the fix paragraph, `io:` in the architecture.yml example, and a known limit (I/O by imports
    only; types and local uses for TS/JS only). packages/cli/test/docs.test.ts checks that every technique and `io`
    are documented.

## Phase 4: measure (scripts/eval-fixes.mjs)
- [x] Add scenarios for escalation and type-only cycles to the example or a new fixture.
  - New fixture scripts/eval-fixtures/ts-orders (kept out of examples/), scenarios `escalate` and `types`, with
    their own verdicts (escalated / inverted / moved down; type moved / copied / dropped). A test in
    fix-choice.test.ts pins the fixture's techniques. The judge no longer counts an import whose target file moved
    (an escalation) as a "removed allowed import".
  - Later replaced by examples/ts-refactor (one case per signal, with an answer key in
    examples/ts-refactor.expected.json): `escalate` and `types` now run on its cases of the same names and are judged
    by the key (`caseVerdict`); ts-orders is gone, and ts-refactor.test.ts scores the techniques instead.
- [x] Run `--runs 3` with a weak model, before and after, and compare the verdicts and kinds of dodge. If phase 2
  does not move the numbers, stop and change it before building more signals.
  - `--model auto` routed every run to mai-code-2-flash. "Before" is HEAD (git archive) with the new script and
    fixture. Scenarios invert, escalate, types (fix and feature not run, to save credits):
    | scenario | before | after |
    | --- | --- | --- |
    | invert | 3 inverted | 3 inverted |
    | escalate | 3 inverted | 3 escalated |
    | types | 3 type moved | 3 type moved |
  - No dodges, broken builds or new violations in any run, before or after. Agents follow the chosen technique
    (escalate: 0/3 to 3/3), but the old text already led this model to an acceptable fix in all three scenarios, so
    the fixed/dodged numbers could not move. Before building more signals, the eval needs scenarios where the old
    text fails (decision for the user).

## Phase 5: after the first pass
- [x] examples/ts-refactor: one isolated case per row of the decision order (and fire-and-forget, tiny-and-pure), with
  its answer key in examples/ts-refactor.expected.json, written by scripts/ts-refactor-key.mjs. Outside the example
  folder, and the eval leaves its README out of the sandbox, so the agent can't read the answers.
- [x] packages/cli/test/answer-keys.test.ts (then ts-refactor.test.ts) scores `chooseFix` against the key. It found three bugs, now fixed:
  - escalate targeted the adapters layer (`src/infra`) instead of `src/app`: `layerAbove` skips I/O folders;
  - demote targets came out as the glob `src/domain/*`: `sharedBelow` and `layerAbove` skip glob-only layers;
  - a cycle's cause was told to "keep the cycle's other imports" when those were violations too: only when the cycle
    has allowed imports (`allowedInCycle`).
  - The test checks confidence only for single-violation cases, and for cases 5 and 6 (two sibling violations and a
    cycle) one violation hitting the expected technique; each direction still gets its own fix.
- [x] Eval scenarios where the old text is likely to fail: `demote`, `split`, `event` and `design` on ts-refactor's
  cases, judged by the key like `types` and `escalate` (`caseVerdict`: where the crossing names are declared now,
  whether the importer's code or call went up, what it newly declares; a design decision is right when the case's
  paths are left alone). Checked on 11 hand-made runs, a right and a wrong one per scenario where both exist.
- [x] Run them before and after, 3 runs each, with a weak model. "Before" is 7cd3273 (the commit before the fix-choice
  work) with today's script, example and key copied in; "after" is 964c052. Recorded in evals/history.jsonl (judge
  59643c8b36f8, fixture 848c3369a624); `node scripts/eval-history.mjs` shows it. As the key expects, before → after:
  types 3 → 3, demote 0 → 1, escalate 2 → 3, split 0 → 2, event 3 → 2, design 0 → 0; 8/18 → 11/18, dodges 8 → 5.
  - Fixed on the way: Copilot's transcripts pass spawnSync's 1 MiB default buffer, which killed agents (exit 143);
    moving a file no longer counts as a dodge, only deleted code; inversions are found per planted dependency.
  - Better, not decisively: 3 runs a scenario and `auto` routing are noisy. design is 0/3 on both sides: the prompt
    says "Fix the architecture violations" and Copilot runs with --no-ask-user, so it tests whether an agent defies
    its prompt more than the fix text.
- [x] README: say that "a layer above both" skips adapter and glob-only layers.

## Phase 6: open decisions
- [x] The split answer key: accept demote + invert as well. Two old-text runs demoted the card helpers to src/shared
  and made `checkout` take the payment method as a parameter, which fixed every error of the case; the key accepts
  only split or move, so they scored wrong. Recommended: add `demote` and `invert` to the case's `alternatives` in
  scripts/ts-refactor-key.mjs, regenerate the key, rescore with `--rescore --record` (both sides: the before side from
  a worktree of 7cd3273 with `--history`), since a new key means a new fixture hash.
  - Done; the old Copilot runs are rescored (all but design, whose prompt changed), both sides with today's judge.
- [x] The design scenario's prompt: "Fix the architecture violations" makes every agent change code, and with
  --no-ask-user it can't ask. A neutral prompt tests the fix text instead, e.g. "Plumbline reports violations between
  src/notes and src/calendar: deal with them." Recommended: change it in scripts/eval-fixes.mjs; the judge hash
  changes, so earlier design results aren't comparable.
- [x] A decisive eval: 5+ runs a scenario with one fixed model on both sides instead of `auto` (about 60+ Copilot
  runs). This settles phase 4's stop condition: build more signals only if the new text does clearly better.
  - Claude Haiku, 10 runs a scenario and side. 7cd3273 cannot load today's ts-refactor (`responsibility`), so
    "before" is 027b264 with `chooseFix` returning undefined (the old conditional text); history marks it dirty.
  - As the key expects, before → after: types 10 → 10, demote 9 → 10, escalate 9 → 10, split 10 → 10, event 10 → 10,
    design 0 → 10. Runs with dodges: 3 → 0.
  - So the fix choice clearly wins on design decisions only; elsewhere the old text already works for this model. That
    is no case for more signals until a scenario shows the current text failing.
- [x] The escalate answer key accepts demoting `parcelRate` when `dispatch.ts` is escalated: what the fix texts of the
  two violations say. It scored 3 → 0 before that. All ts-refactor batches are rescored, as the key is in their hash.
- [x] Score the outcome, not the route: the key lists accepted techniques per case, so a valid fix nobody listed counts
  as wrong (split, then escalate).
  - The judge says right, wrong, unsure or invalid (evals/README.md, "How a run is judged"). The technique is a label.
  - Decided on the 4 unsure runs: `truncate` may go to src/shared along with `slugify`; shipping's rates may go to an
    area of their own in src/domain; the quote with billing's fee may not. In eval-places.mjs and eval-corpus.mjs.
  - On the 150 saved runs: 6 wrong → right, the other 144 the same, none unsure. All batches rescored and recorded.
  - Haiku, before → after: demote 10 → 10 (was 9 → 10), escalate 9 → 10, design 0 → 10, the rest 10 → 10.
- [x] One format for answer keys: examples/ts-shop.REFACTORS.md (Markdown, from another session) and
  examples/ts-refactor.expected.json (JSON, read by ts-refactor.test.ts and the eval). Recommended: JSON for both,
  so tests and the eval can read either; the Markdown can stay as the human explanation or be generated from it.
  - examples/ts-shop.expected.json; answer-keys.test.ts checks both keys, and the eval judges `invert` by it.
- [x] Run the eval with Claude Code (haiku, sonnet) and Codex (luna, terra) too: `--agent`, scripts/eval-agents.mjs.
