# Plumbline

A live dependency structure matrix (DSM) and architecture guardrail for developers, CI and coding agents.

You declare the intended architecture once in `architecture.yml`: layers of folders, and rules with a reason.
Plumbline parses the code with tree-sitter, resolves imports to project files where possible, and checks those dependencies against
those rules. The same rules then act as a guardrail in three places:

- **CLI and CI**: `plumbline check` exits with status 1 when it finds errors, and `--format github` emits GitHub Actions annotations.
- **Coding agents (MCP)**: an agent asks `can_import` *before* writing an import, and `check_rules` after.
- **Humans**: an interactive HTML matrix, live while you edit (`plumbline watch`).

This is the MVP: core engine, TypeScript/JavaScript, Python, Go, Java, C#, Rust, PHP and Ruby, CLI, MCP server,
HTML report and an agent skill.
The VS Code extension is next (see Roadmap).

## Quick start

Requires Node.js 20+ (CI uses Node.js 22) and pnpm. Clone Plumbline once, build it, and make the CLI available on your PATH.

```sh
git clone https://github.com/appcraft-nl/plumbline.git
cd plumbline
pnpm install && pnpm build
(cd packages/cli && npm link)
plumbline --version
```

## Coding agents

### Install the skill

Plumbline has marketplaces for both agents, with the same skill bundled in each plugin. Build and install the
Plumbline CLI using the quick start above. The MCP server can also be configured for each project.

**Codex**

```sh
codex plugin marketplace add appcraft-nl/plumbline
codex plugin add plumbline@plumbline
```

**Claude Code**

```sh
claude plugin marketplace add appcraft-nl/plumbline
claude plugin install plumbline@plumbline
```

To install from a local checkout, substitute its absolute path for `appcraft-nl/plumbline` in the marketplace
command. Start a new agent session after installing. Invoke `$plumbline:plumbline` in Codex or
`/plumbline:plumbline` in Claude Code, with `init`, `check`, `live` or `stop` as the argument. `check` reports every
violation with its evidence and a concrete fix, without changing files; add a path to limit it to that file or folder.

### Adopt Plumbline in an existing codebase

1. Open a coding agent in the root of your project and run `$plumbline:plumbline init` (Codex) or
   `/plumbline:plumbline init` (Claude Code). The agent examines the code, proposes intentional layers and rules,
   and validates them against real imports before writing `architecture.yml`. If the file already exists, the agent
   reviews it and proposes changes for approval.
2. Review the configuration and the initial violations. Existing dependencies that break the intended architecture
   can be addressed during subsequent work.
3. Run `$plumbline:plumbline live` or `/plumbline:plumbline live` to explore the live matrix while editing.

For a CLI-only setup, run the following from the project root. Skip `init` if you already have an architecture file.

```sh
plumbline scan                 # works before architecture.yml exists
plumbline init                 # heuristic starter (alternative to agent-driven init)
plumbline check
plumbline watch --detach
```

### Start a new codebase

Open the agent in the new project root and invoke the same `init` skill with a description of the application,
its planned modules and preferred architecture. For example:

```text
$plumbline:plumbline init Design the architecture for a new TypeScript app with UI, application,
domain and infrastructure folders. Keep domain logic independent of the UI and infrastructure.
```

In Claude Code, use `/plumbline:plumbline init` with the same description. Review the proposed `architecture.yml`
and commit it with the project. Its declared paths may refer to folders and files that have yet to be created.
Use the live matrix and run `plumbline check` as you add code.

### Keep agents using the architecture

Add these instructions to your project's `AGENTS.md` or `CLAUDE.md` so the workflow applies to future tasks:

```markdown
Use the Plumbline skill for structural changes and cross-folder imports.
Read architecture.yml before structural work, check can_import before adding cross-folder imports,
and run check_rules after editing. Use the equivalent Plumbline CLI commands when MCP is unavailable.
```

Commit `architecture.yml` and run `plumbline check` in CI once the CLI is installed there.
Use `plumbline check --format github` for GitHub Actions annotations.

### MCP

MCP is optional because the skill also supports the CLI. Configure it for the target project to give the agent
direct access to live dependencies and rules.

**Codex** — add to `.codex/config.toml` in a trusted project:

```toml
[mcp_servers.plumbline]
command = "plumbline"
args = ["mcp", "-C", "/absolute/path/to/your/project"]
```

**Claude Code** — add to the project's `.mcp.json` (this repo's [`.mcp.json`](.mcp.json) is an example):

```json
{ "mcpServers": { "plumbline": { "command": "plumbline", "args": ["mcp", "-C", "/absolute/path/to/your/project"] } } }
```

Replace the example path with the absolute path to the target repository and restart the agent.

**VS Code** — with the Plumbline extension installed (see [Development](#development)), agents in VS Code get a
`Plumbline: <folder>` server for every folder with an architecture file, without an `.mcp.json` or anything on PATH.

Tools: `get_architecture`, `can_import`, `check_rules`, `get_dsm`, `who_depends_on`, `dependencies_of`, `find_cycles`.
The server watches the repo, and applies pending file changes before each answer, so an agent sees the import it just wrote.
[`skill/plumbline/SKILL.md`](skill/plumbline/SKILL.md) tells an agent when to call which tool, with the CLI as fallback. The `init` and `check`
workflows live in `init.md` and `check.md` beside it, so they load only when used.

### Automatic architecture checks with hooks

The built-in `plumbline hook` command works with both Codex and Claude Code `PostToolUse` hooks. It reads the edit event
from stdin, finds the nearest architecture configuration for each edited source file, and returns violations involving
those files as feedback to the agent. The implementation uses Node.js, so no Bash or separate hook script is needed.
It keeps parse results in the temp folder (`plumbline-parse-*.json`, one per project), so each run parses only the
files that changed since the last one.

With `plumbline` on PATH, add or merge the same configuration into `.codex/hooks.json` for Codex or
`.claude/settings.json` for Claude Code:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          {
            "type": "command",
            "command": "plumbline hook",
            "timeout": 30
          }
        ]
      }
    ]
  }
}
```

Start the agent in the target project after configuring the hook. In a trusted Codex project, review and enable it using
`/hooks`. Codex maps the `Edit` and `Write` matchers to its `apply_patch` tool, including multi-file patches.
See the [Codex hook documentation](https://learn.chatgpt.com/docs/hooks) and [Claude Code hook documentation](https://code.claude.com/docs/en/hooks).
The hook uses Claude's project directory or Codex's Git root (falling back to its working directory) and accepts
`-C <root>` to set the boundary explicitly. It discovers the Git root directly from the filesystem.

The hook stays silent on clean edits and returns JSON feedback for violations, including their reasons, offending imports, fixes
and what not to do, marked `introduced` or `existing` in a Git work tree. It also reports the imports an edited file passes
on by re-exporting them, and look-alikes the edited file exports or imports.
The edit has already occurred when feedback is delivered. The agent can correct newly introduced violations and report
existing ones. Keep `plumbline check` in CI to catch violations from all changes, including shell commands and manual edits.

This repo's [`.claude/settings.json`](.claude/settings.json) invokes its local build directly through Node.js. Claude Code
also supports this executable-and-arguments form in other projects if the CLI has not been linked onto PATH:

```json
{
  "type": "command",
  "command": "node",
  "args": ["/absolute/path/to/plumbline/packages/cli/dist/bin.js", "hook"]
}
```

For local skill development, create a symlink from `.claude/skills/plumbline` or `.agents/skills/plumbline` to
`../../skill/plumbline` (these links are gitignored).

## CLI reference

Try the included TypeScript example from the Plumbline checkout:

```sh
plumbline check -C examples/ts-shop     # 3 deliberate violations
plumbline report -C examples/ts-shop -o dsm.html
plumbline watch --detach -C examples/ts-shop
```

Run `watch` without `--detach` to keep the server in the foreground. The default URL is `http://127.0.0.1:4173`,
with a free port chosen automatically if needed. The command prints the actual URL. To stop the background server,
run `plumbline watch --stop -C examples/ts-shop`.

| Command | What it does |
| --- | --- |
| `plumbline scan [--json]` | File and folder paths, their dependencies and cycles (`--json` returns the matrix tree and cells) |
| `plumbline check [--format text\|json\|github] [--strict]` | Violations and look-alikes, each with a suggested fix and what not to do. Exits 1 on errors (and warnings with `--strict`). `--json` is shorthand for `--format json` |
| `plumbline report [-o file]` | Self-contained interactive HTML matrix |
| `plumbline watch [-p port] [--open]` | Incremental re-analysis on save, live matrix served locally, new and fixed violations in the terminal |
| `plumbline watch --detach [--no-open]` / `--stop` | Background server, one per root (reused for the same configuration and build), opening the browser by default; stops 10 minutes after the last page closes |
| `plumbline deps <target> [--out] [--json]` | Imports into a file or folder from elsewhere, or imports out of it with `--out` |
| `plumbline can-import <from> <to> [--names a,b] [--json]` | May `from` import `to`? Works for files that don't exist yet. With `--names`, names `to` re-exports are checked against the files that define them; without, it says which re-exported names `from` may not import. Exits 1 when disallowed |
| `plumbline init` | Heuristic starter `architecture.yml` using the current folder structure and dependency order |
| `plumbline hook` | Read a Codex or Claude Code `PostToolUse` edit event on stdin and return architecture violations as feedback |
| `plumbline mcp` | MCP server on stdio |

All commands take `-C <root>` and `-c <architecture file>`.

## architecture.yml

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/appcraft-nl/plumbline/main/packages/core/architecture.schema.json
version: 1                           # optional, defaults to 1
exclude: [examples]                   # additional paths or globs to skip
layers:                              # top to bottom, by path: depend only on layers below
  - path: src/ui
  - path: src/app
    responsibility: Use cases; wires infrastructure to the domain.   # optional: what belongs in the path
  - siblings:                        # one layer of paths that must not depend on each other
      - path: src/billing
      - path: src/shipping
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
to the most specific path named in `layers` or `rules`. Globs resolve to concrete paths, so `packages/lang-*` names
each plugin separately. Other files are grouped by their first two folders. Root files without a declaration are grouped under `.`.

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
HTTP or mail client, a package listed under `io`, or, as weaker evidence, a file in an `infra` or `adapters` folder).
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

"A layer above both" is the nearest layer above the two paths that names folders and holds no adapters: layers of only
globs (`src/domain/*`) and `infra` or `adapters` folders are skipped, since use cases and wiring don't belong there.
"A path both may depend on" is the importer when the imported path is above it, else the nearest layer below both that
names folders.

For the techniques themselves, what only hides a dependency, and how to choose, see
[docs/breaking-dependencies.md](docs/breaking-dependencies.md).

Violations in `check --json` and MCP `check_rules` carry the `technique` and a `confidence`: `high` when the code
settles it, `low` when it rests on weaker signals (the fix then says what to check first), `none` for a design
decision. Several names on one dependency each get their own sentence, and the violation the technique that needs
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
[`packages/core/architecture.schema.json`](packages/core/architecture.schema.json), for completion, hover docs and inline
errors; `plumbline init` writes it. The schema is generated from the parser's own definition (`pnpm schema`).

Plumbline's own [`architecture.yml`](architecture.yml) is a real example; CI checks it on every PR.

## How it works

```
packages/
  core/             parse (web-tree-sitter, WASM) → resolve → module graph → DSM, cycles, rules, watcher
  lang-typescript/  .ts .tsx .mts .cts .js .jsx .mjs .cjs: import/export/require/import(), tsconfig paths, workspace packages
  lang-python/      .py .pyi: import / from-import, relative imports, src/ and lib/ layouts, submodules imported by name
  lang-go/          .go: go.mod module path → package files
  lang-java/        .java: package declarations → type files; on-demand, static and nested-type imports
  lang-csharp/      .cs: namespace declarations (block, file-scoped, nested) → files; static, alias and global usings
  lang-rust/        .rs: mod declarations, use trees, crate::/self::/super:: paths in code, Cargo workspace crates
  lang-php/         .php: use clauses via composer.json PSR-4 or namespace declarations, \Qualified\Names, includes
  lang-ruby/        .rb .rake: require/require_relative/autoload, constants → files by Zeitwerk naming (app/*, lib)
  viz/              DSM → self-contained HTML (page/: the page's HTML, CSS and scripts, inlined)
  mcp/              MCP server over a live project
  cli/              the plumbline command; wires the languages together (live/: the watch server)
skill/plumbline/    agent skill
examples/           ts-shop, js-shop, python-shop, go-shop, java-shop, csharp-shop, rust-shop, php-shop,
                    ruby-shop, rails-shop
```

- **Language independence.** A language plugin supplies tree-sitter queries (`queries/imports.scm`), a resolver, test globs and a list of config files
  (`LanguagePlugin` in `packages/core/src/language.ts`). Where an import names a package or namespace rather than a
  file (Java, C#), the query also captures what each file declares, and the resolver looks the name up. The shared
  engine runs in Node.js with WASM grammars.
- **Matrix.** Columns depend on rows. Weighted cells count distinct import statements between sibling paths.
  Expand folders from either axis to reveal files and subfolders. The top level starts open, single-child folder
  chains expand together, and the browser remembers your folder choices per project. Siblings are ordered by layer,
  then by dependency order. Filter paths or hide weights to focus the view.
- **Details.** Select any off-diagonal cell, including across folders, to inspect imports and their file and line
  evidence. Select a file to see its incoming and outgoing dependencies, or follow file links in the details panel.
  Cell selections highlight their row and column and follow visible ancestors when folders collapse. The sidebar is
  resizable. Red cells show errors, amber cells show warnings, and amber borders identify sibling cycles. A cell in a
  cycle shows the loop it is part of and whether its imports are the ones to remove: those that point against the
  layers first, otherwise those with the fewest imports. `plumbline check` and `find_cycles` name the same imports.
- **Live page.** `plumbline watch` serves the matrix from a small local server (`packages/cli/src/live/`, with the
  page's side in `packages/viz/page/live.js`): background start, one server per root, updates pushed over server-sent
  events, takeover of the port when a newer server replaces it, idle shutdown. A background server restarts itself
  after a rebuild of Plumbline (its version includes a hash of the built packages), and open pages reload. In the
  live view, file labels have an action to open the source file in its default desktop application.
- **Incremental.** Each file's imports are cached with a content hash. A changed file is re-parsed and its imports
  re-resolved. Adding or deleting a file re-resolves all imports, since it can change what other imports point to.
  Changes to `architecture.yml`, `tsconfig.json`, `go.mod`, `Cargo.toml`, `composer.json` and similar files refresh
  resolution and may change which source files are scanned. A file that changes the package or namespace it
  declares re-resolves all imports too. Existing unchanged files reuse their parsed imports.
  Watch events are debounced (150 ms) so a `git checkout` becomes one batch.

### Known limits

Tree-sitter sees syntax only: dependency injection, reflection and string-built imports are invisible. Outside
TypeScript and JavaScript, re-exports through barrel files count as a dependency on the barrel. Imports that cannot be resolved to scanned
project files are counted as external, including missing imports and third-party packages. The fix chosen for a
violation finds I/O by imports, so globals such as `fetch`, `console` or a clock are not seen; types and the names a
file uses itself are known for TypeScript and JavaScript only, and other languages are judged by file. Per language:

- **Go**: a package import resolves to the scanned source files in that package.
- **Java**: an import resolves to the file named after the type. Types used from their own package need no import,
  so they show no edge.
- **C#**: a `using` of a namespace depends on every file that declares it. Names written out in full without a
  `using` are not seen.
- **Rust**: paths in code count only when they start at `crate`, `self` or `super`. Imports in `#[cfg(test)]`
  modules are skipped.
- **PHP**: names count when imported with `use` or written fully qualified (`\App\Mailer`). Relative names and
  dynamic includes are not seen.
- **Ruby**: constants resolve by file naming under `app/*` and `lib/`, so Rails apps need no `require`. Constants
  that match no project file (Rails, gems) are not counted as external. Code loaded under other names (custom
  inflections, `const_get`) is not seen.

**Uses in VS Code.** The extension's matrix can weigh cells by uses instead of imports: how often the importing files
refer to the symbols the imported files declare, not counting the import itself. The language servers of the
installed VS Code extensions count them, so Plumbline stays syntax-only everywhere else. A cell with no language
server data is hatched and still counts its imports. Uses miss what the language server misses:

- A language without an installed extension has no data. The first file of a language waits up to 5 seconds for its
  extension to start.
- A language server that is still loading the project answers with partial results, which look like few or no uses:
  TypeScript for the first seconds, Java (Red Hat's extension, Maven) until its project import is done. Counts are
  redone after each change, and when "by uses" is picked again.
- References the language server can't link are not counted, such as a CommonJS `require` of a TypeScript file.
- In an import over several lines, the names on lines other than the specifier's count as uses.

### Stability

Plumbline is at 0.x. Until 1.0, the JSON that `plumbline scan --json` prints and the responses of the MCP tools are not a
stable format: their shape can change in any release, without a deprecation period. The `architecture.yml` format and
the CLI commands and options are kept compatible where possible.

## Roadmap

1. VS Code extension: hosts the core, renders the matrix in a webview, jump to code, LSP-weighted cells, registers the MCP server.
2. Team tier: history and trends, PR comments, multi-repo views.
3. Pass-through re-exports in more languages: Python `__init__.py` files that only re-export (`from .x import *`), Rust `pub use`.

## Development

```sh
pnpm install
pnpm test          # builds, then runs vitest
pnpm check:self    # Plumbline checks its own architecture
```

The VS Code extension lives in `packages/vscode` and ships unbundled, so the language plugins find their grammars and
queries as they do in the CLI:

```sh
pnpm build
pnpm --filter plumbline-vscode package    # packages/vscode/build/plumbline-vscode-<version>.vsix
pnpm --filter plumbline-vscode test:vsix  # installs it in a separate VS Code and scans examples/ts-shop
```

`test:vsix` downloads the lowest VS Code the extension supports, unless `VSCODE_EXECUTABLE` names one.
