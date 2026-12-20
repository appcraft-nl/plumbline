# The bigger plan: architecture guardrails that lead agents to the right fix

What the current work is aiming for. The steps to get there are in the phase plans (`PLAN.md`,
`PLAN-git-history.md`); this file holds the ideas they share, so each new plan can be checked against them.

## The goal
An agent that hits a Plumbline violation should change the design so the dependency goes away. It should not change
the code just enough for the checker to stop seeing the problem. Reporting violations is the easy part. The value is
in what the agent does next, and that should hold for weaker models as well as strong ones.

## Ideas we follow

### 1. Fix the dependency, don't hide it
- There are always cheaper ways to make an error go away: re-export the target from an allowed path, copy the code,
  wrap it, import it inside a function or with `import()`, reach it through an alias, or edit `architecture.yml`.
- Plumbline sees through as many of these as it can: it follows re-exports and names through wrappers, resolves
  aliases, and reports copies as `lookalikes`. Every fix comes with an `avoid` list that names the dodges for that
  violation.
- `architecture.yml` belongs to the user. An agent changes it only when asked, never to make an error go away.

### 2. The tool decides, the agent carries it out
- Choosing a fix (which edge to cut, which technique, where the code goes) is where models go wrong, weaker ones most
  of all. Wherever the decision can be made from the code, Plumbline makes it and hands over one specific fix.
- So far: `breakAt` names the imports that break a cycle, `causedBy` ties a cycle to the error that closes it, and the
  fix names the symbols to move or the interface to declare.
- Next (`PLAN.md`): choose the technique per name from signals in the code (type or value, who uses it, what it
  imports, whether it reaches I/O), in a fixed order: move, demote, invert, escalate, split.

### 3. Some calls belong to a person
- Ownership ("does `Money` belong in billing or shared?"), merging modules, and loosening a rule are design decisions.
  When the signals don't settle it, Plumbline says it is a design decision and asks. It doesn't guess.
- Confidence is part of the output: a fix without it reads to the agent as an order.

### 4. Agents fix what they caused
- A violation is `introduced` (added by this piece of work) or `existing` (there before it started). Agents fix
  introduced ones and report existing ones, which may be deliberate.
- "Before this piece of work" should mean where the branch split off, not the last commit (`PLAN-git-history.md`).

### 5. I/O stays at the edges
- Code that does I/O is inverted, not moved down: the lower layer declares what it needs, a higher layer implements
  it, and the composition root wires them together. Pure code can move.

### 6. Measure instead of guessing
- `scripts/eval-fixes.mjs` runs real agents on copies of an example and scores what they changed: fixed, dodged (and
  how), broken, or new violations. Each change to fix texts, the skill or the signals is checked against it, with
  weak models as well as strong ones.
- A change that doesn't move the eval's numbers gets revised, not built on.

### 7. One set of rules, everywhere
- The same `architecture.yml` and the same fixes go to the CLI and CI, the MCP tools (`can_import` before an import,
  `check_rules` after), the skill, the HTML matrix and VS Code. A fix text gets better everywhere at once.

## Open questions
- How far signals can stand in for judgment: intent and domain ownership can't be computed.
- How to tell reaching I/O from hidden side effects (globals, singletons, clocks) without a full effect analysis.
- Whether a technique per name, with several names on one edge, overloads the agent more than one fix per edge.
- Which dodges the eval doesn't yet score (for example `import type` hiding a value use).
