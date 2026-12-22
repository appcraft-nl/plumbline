# Breaking dependency cycles and unwanted dependencies

A reference for the refactorings that remove a dependency that shouldn't be there: one that closes a cycle, points up
a layer, or couples two siblings. Which ones really fix it, which only hide it, and how to choose between them.
Plumbline uses the same techniques for the fixes it suggests (see "How Plumbline chooses" below).

## The techniques

### Move code so the dependency disappears
- **Move.** If A depends on B only because of one function or type, move it to the module it belongs in. Often the
  real fix: the dependency was a sign that the code was in the wrong place.
- **Demote** (extract a shared lower module). Move what both sides need (types, constants, pure helpers) into a module
  C below both: A → C and B → C instead of A ↔ B.
- **Escalate.** Move the code that needs both A and B up into a module above them that may depend on both.
  Orchestration and use cases usually belong there.
- **Split a module.** When a few files of a large module make the cycle, move them out into their own module. Often
  only one part of the module was involved.
- **Merge.** If two modules can't exist without each other, they may really be one. A design decision for a person.

### Reverse the direction
- **Dependency inversion.** The higher-level module declares an interface, and the lower-level one implements it. The
  dependency flips while the call still goes the same way at run time. The standard way to keep I/O and
  infrastructure at the edges.
- **Callbacks and function parameters.** Pass the behaviour in instead of importing it: inversion without a
  declared interface.
- **Dependency injection with a composition root.** Only the entry point knows the concrete implementations and wires
  them together.

### Decouple the communication
- **Events, observer, publish/subscribe.** B announces that something happened and A subscribes, so B never imports A.
  A good fit when the caller ignores the result (fire-and-forget).
- **Mediator.** A third module coordinates the two that used to talk to each other.
- **Plain data instead of objects.** Pass IDs, DTOs or records instead of rich objects whose type brings in the
  other module.

### Cheap but legitimate
- **Duplicate a trivial helper.** A copy of a three-line pure function can be better than a dependency. Say that it is
  a copy, and why.

## What hides a dependency without fixing it
These make a checker stop seeing the dependency, but the design is as coupled as before:
- type-only imports (`import type`) used to keep a runtime cycle out while the types still couple the modules;
- lazy or dynamic imports (`import()`, `require()` inside a function), and imports moved into a function;
- service locators, global registries and singletons: the dependency is still there, only invisible;
- re-exporting the target from a module the importer may use, or wrapping it there without code of its own;
- copying non-trivial code, so two versions drift apart;
- moving code into a `utils` or `common` grab-bag, or behind a barrel file, which often only moves the cycle;
- changing the architecture rules to allow the dependency, unless that is the decision.

Plumbline follows re-exports and wrappers, counts type-only and dynamic imports as dependencies, and reports copies as
lookalikes, so most of these don't make its errors go away.

## Choosing a technique
Look at the few names that cross the dependency you want to remove, then use facts about each one that the code can
tell you:

| Signal | Points to |
|---|---|
| Only types or interfaces cross | **move the types** to the importer, or below both |
| The name reaches I/O (file system, network, database, an `infra` module) | **invert**: the importer declares what it needs |
| A pure name only the importer uses | **move** it into the importer |
| A pure name used by both sides | **demote** it to a module below both |
| The name's code imports from both sides | **escalate** the importer's code into a module above both |
| A few files of a large module make the cycle, tied to nothing else in it | **split** them out |
| The importer calls it and ignores the result | **event or callback** |
| A tiny pure helper | **duplicate** it (say so), or demote it |
| Many imports both ways | **ask a person**: a design decision, not a refactoring |

The order matters. Check heavy coupling both ways first: no single move fixes it. Check I/O before any value moves:
moving code that does I/O down a layer drags the I/O with it, so it is inverted instead.

### What the signals can't settle
- **Ownership.** Whether `Money` belongs in billing or in a shared module is a question about the domain. Signals say
  whether a move is possible, not whether it is right.
- **Purity.** "Reaches I/O" is an approximation from imports and, in TypeScript and JavaScript, globals such as `fetch`.
  Other hidden side effects (singletons, the clock, logging) slip past it.
- **Fire-and-forget** needs a look at the call sites, not just the imports, so it is the weakest signal.
- **Several names on one dependency** can each need a different technique.

## How Plumbline chooses
For each layer, sibling or rule violation, and for each import that breaks a cycle, Plumbline picks one technique
from these signals and states it in the violation's `fix`, with a `technique` and a `confidence` in `check --json`
and the MCP `check_rules` tool. The table and the exact rules are in the [architecture configuration reference](architecture.md).
The code is in `packages/core/src/signals.ts` (the signals) and `packages/core/src/fix-choice.ts` (the choice).

`examples/ts-refactor` has one planted case per signal, with the expected fix in
`examples/ts-refactor.expected.json`. `packages/cli/test/answer-keys.test.ts` scores Plumbline against it, and
`scripts/eval-fixes.mjs` scores what coding agents do with its fixes.

## Further reading
- John Lakos, *Large-Scale C++ Software Design* (1996): levelization, with escalation, demotion, opaque pointers,
  dumb data, redundancy, callbacks and factoring.
- Robert C. Martin: the Acyclic Dependencies Principle and the Dependency Inversion Principle, in *Agile Software
  Development: Principles, Patterns, and Practices* (2002) and *Clean Architecture* (2017).
