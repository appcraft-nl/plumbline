# Architecture configuration

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/appcraft-nl/plumbline/main/packages/core/architecture.schema.json
version: 1                           # optional, defaults to 1
exclude: [examples]                   # additional paths or globs to skip
layers:                              # top to bottom, by path: depend only on layers below
  - path: src/ui                     # a folder or file, not a glob
    responsibility: Screens and user interaction.   # required: what belongs in the path
  - path: src/app
    responsibility: Use cases; wires infrastructure to the domain.
  - siblings:                        # one layer of paths that must not depend on each other
      - path: src/billing
        responsibility: Invoices and payments.
      - path: src/shipping
        responsibility: Parcels and delivery.
  - path: src/domain
    responsibility: Pure business rules, no I/O.
rules:
  - name: UI goes through the application layer
    from: src/ui                     # path or glob (packages/lang-*)
    allow: [src/app]                 # or deny: [...]
    severity: error                  # or warn
    reason: Screens must not reach into persistence directly.
cycles: warn                         # optional, defaults to warn; also accepts error or off
io: ['@acme/*', kafkajs]             # optional: packages that do I/O, besides those Plumbline knows
```

Plumbline checks dependencies between architecture paths. A path covers everything below it, and each file belongs
to the most specific path named in `layers` or `rules`. Every path in `layers`, siblings included, needs a
`responsibility`, so layers take no globs: list each path with its own. `check` and MCP `check_rules` warn about a source
folder in no layer (`unlisted`), since only cycles are checked there: list it, or add it to `exclude`. Files beside the
declared paths, and folders a rule applies to, are not reported. Globs work in `exclude` and `rules`, where they resolve to concrete paths: `packages/lang-*` in a rule names
each plugin separately. Patterns use `*` for any number of non-slash characters, `?` for one non-slash
character, and `**` across directories. A `**/` prefix also matches zero directory segments. Brackets, braces and
other regex metacharacters are literal. Other files are grouped by their first two folders. Root files without a declaration are grouped under `.`.

When parts of a project stand beside each other instead of in one stack, use `groups` in place of `layers`:

```yaml
groups:
  - name: Application                # each group has a name and its own layers
    layers:
      - path: src/Http
        responsibility: Controllers.
      - path: src/Domain
        responsibility: Business rules.
  - name: Around the application
    layers:
      - siblings:
          - path: lib
            responsibility: Mail and other libraries.
          - path: config
            responsibility: Settings.
```

Layers are checked within a group and numbered from its top (`layer 2 of Application`). Imports between groups are
allowed in both directions; `rules` can forbid some of them, and cycles through several groups are still reported. The
matrix page draws the groups side by side.

Build output, dot folders and common test files are skipped by default. Each language supplies its own patterns,
such as `*.test.ts`, `*_test.go`, `test_*.py`, `*Test.java`, `*_spec.rb`, and files under `test/`, `tests/` and
`spec/`. Cycles between architecture paths warn by default. `check` and MCP `get_architecture` point out rules already covered by layers for the scanned paths.
MCP `get_architecture` gives each path with its `responsibility`, so agents know what belongs where before they write code.
The dependency matrix (`report`, `watch` and the VS Code extension) draws the layers as boxes with their responsibilities and violations, and shows a
path's responsibility in its tooltip and in the details of the files it covers.

A file that only re-exports (TypeScript and JavaScript files with nothing but `export … from` statements) is not a
boundary. Importing it counts as importing what it re-exports, so `src/ui` can't get past the rule above with an
`src/app/pricing.ts` that only says `export { formatPrice } from '../domain/pricing'`. The violation names the chain
(`src/ui/App.tsx:2 -> src/app/pricing.ts -> src/domain/pricing.ts`) and marks the cell of the import to change. A file
with code of its own, such as a facade, stays a boundary for what it defines, but not for names it passes on: importing
`formatPrice` from an `src/app/checkout.ts` that re-exports it (`export { formatPrice } from …`, `export *`, or an
import exported again) counts as importing it from `src/domain/pricing.ts`. A namespace import (`import * as app`, or a
whole `require()`) counts by the members the file uses (`app.formatPrice`); one used any other way is left alone. The matrix and cycles count direct imports only. This always applies: there is no
switch to turn it off.

Each violation's fix names what is used and from where (`` `formatPrice` from src/domain/pricing.ts ``), and its
`avoid` list says what is not a fix: re-exporting or copying it into an allowed path, editing `architecture.yml`, or
importing the same file under another specifier. For a dependency on a higher layer or a sibling, and for each import
that breaks a cycle, Plumbline chooses the fix from the code instead of leaving it to the agent: per name that crosses
the dependency, it looks at whether the name is a type or a value, which files use it (its own file too), what its
file imports, and whether that file reaches I/O within two imports (a Node built-in such as `fs`, a common database,
HTTP or mail client, a package listed under `io`, in TypeScript and JavaScript a network or storage global such as
`fetch` or `localStorage`, or, as weaker evidence, a file in an `infra` or `adapters` folder).
The first technique that fits wins:

| Technique | When | What the fix says |
| --- | --- | --- |
| `move-types` | the name is a type (an interface, a type alias, or a class imported only with `import type`) | move it into the importer, or into a path both may depend on when its own side uses it too; for a class, declare the interface the importer needs |
| `invert` | the name's file reaches I/O | declare what the importer needs there, implement it in the imported path, and pass it in from a layer above both |
| `move` | a pure value only the importer uses, whose file imports nothing else of its path | move it into the importer |
| `demote` | the same, but other files use it too | move it into a path both may depend on |
| `escalate` | its file imports from both sides, so it cannot move into the importer | move the importer's code that uses it into a layer above both |
| `split` | its file needs a few files of its path (at most half of it) that do no I/O | move those files out of the path into one both may depend on |
| `design-decision` | none of these, or the two paths import each other heavily (5 imports or more each way) | no fix: ask the user how the two should depend on each other, and never merge them |

"A layer above both" is the nearest layer above the two paths that holds no adapters:
`infra` and `adapters` folders are skipped, since use cases and wiring don't belong there.
"A path both may depend on" is the importer when the imported path is above it, else the nearest layer below both that
is a single path. Shared code belongs to no one sibling, so siblings are named only when there is no such layer.

For the techniques themselves, what only hides a dependency, and how to choose, see
[Breaking dependency cycles and unwanted dependencies](breaking-dependencies.md).

Violations in `check --json` and MCP `check_rules` carry the `technique` and a `confidence`: `high` when the code
settles it, `low` when it rests on weaker signals (the fix then says what to check first), `none` for a design
decision. In languages other than TypeScript and JavaScript only imports are known, so `move` and `demote` are `low`
there: the fix says to check for I/O through a built-in and, for `move`, for other uses of the name on its own side. Several names on one dependency each get their own sentence, and the violation the technique that needs
most. Without imports to go by (`can_import` before the import exists), the fix moves the code down only if it is pure
(no I/O, and no imports that would have to move with it) and inverts the dependency otherwise. Moving code that does
I/O down is on the `avoid` list. A cycle that only layer or rule errors close (every import to remove breaks
one) is *caused by* them: its message and `causedBy` name those errors, its fix is theirs, and it names the cycle's
other imports as allowed, so that cutting or copying around them is on the `avoid` list. The error says its import
closes the cycle too. The cycle still warns. A copy is caught as a *look-alike*, a warning: a path imports a name
from a file it may use, and a file in a path it may not use exports the same name. A function under any name that only
passes its call on to such a file (`(n) => formatPrice(n)`) counts as a copy too. In a Git work tree, `check --json`,
MCP `check_rules` and the hook mark each violation `introduced` (uncommitted changes added one of its imports, listed
in `introducedEdges`) or `existing`, so an agent fixes the first and only reports the second.

Unknown keys are errors (with the closest known key suggested), so a typo can't silently switch a check off. A key
added by a later Plumbline is refused the same way, with a hint to upgrade, so an older Plumbline never checks a file
it only half understands; such additions keep `version: 1`. A file with a higher `version`, raised only when an
existing key changes meaning, is refused rather than misread. Layers, their paths and rules are mappings so that they
can take new keys. The first line points editors
with YAML language support (VS Code's YAML extension, JetBrains IDEs, Zed, Neovim) at the JSON Schema in
[`packages/core/architecture.schema.json`](../packages/core/architecture.schema.json), for completion, hover docs and inline
errors; `plumbline init` writes it. The schema is generated from the parser's own definition (`pnpm schema`).

Plumbline's own [`architecture.yml`](../architecture.yml) is a real example; CI checks it on every PR.
