# Plumbline

A live dependency structure matrix (DSM) and architecture guardrail for developers, CI and coding agents.

You declare the intended architecture once in `architecture.yml`: layers, modules and rules, each with a reason.
Plumbline parses the code with tree-sitter, resolves every import, and checks the real dependencies against
those rules. The same rules then act as a guardrail in three places:

- **CLI and CI**: `plumbline check` fails the build and annotates the PR.
- **Coding agents (MCP)**: an agent asks `can_import` *before* writing an import, and `check_rules` after.
- **Humans**: an interactive HTML matrix, live while you edit (`plumbline watch`).

This is the MVP: core engine, TypeScript/JavaScript, Python and Go, CLI, MCP server, HTML report and an agent skill.
The VS Code extension is next (see Roadmap).

## Quick start

```sh
pnpm install && pnpm build
node packages/cli/dist/bin.js check -C examples/ts-shop     # 3 deliberate violations
node packages/cli/dist/bin.js report -C examples/ts-shop -o dsm.html
node packages/cli/dist/bin.js watch -C examples/ts-shop     # live matrix at http://127.0.0.1:4173
node packages/cli/dist/bin.js watch --detach -C examples/ts-shop   # same, in the background; opens the browser
```

To use `plumbline` as a command: `cd packages/cli && npm link`.

| Command | What it does |
| --- | --- |
| `plumbline scan [--json]` | Modules, their dependencies and cycles (`--json`: the full matrix) |
| `plumbline check [--format text\|json\|github] [--strict]` | Violations; exit 1 on errors (and warnings with `--strict`) |
| `plumbline report [-o file]` | Self-contained interactive HTML matrix |
| `plumbline watch [-p port] [--open]` | Incremental re-analysis on save, live matrix in the browser, new and fixed violations in the terminal |
| `plumbline watch --detach` / `--stop` | The same server in the background, one per root (a second run reuses it), opening the browser; stops 10 minutes after the last page closes |
| `plumbline deps <target> [--out]` | Who depends on a file, folder or module (or what it depends on) |
| `plumbline can-import <from> <to>` | May `from` import `to`? Works for files that don't exist yet |
| `plumbline init` | Starter `architecture.yml` from the current structure |
| `plumbline mcp` | MCP server on stdio |

All commands take `-C <root>` and `-c <architecture file>`.

## architecture.yml

```yaml
include: [src]                       # folders to analyse (default: everything)
exclude: ["**/*.test.ts"]            # node_modules, .git, dist, build... are always skipped
modules:                             # optional explicit modules; first match wins
  ui: src/ui
  infra: [src/db, src/http]
moduleDepth: 2                       # other files are grouped by their first N folders
layers:                              # top to bottom: depend only on layers below
  - ui
  - app
  - [billing, shipping]              # siblings: must not depend on each other
  - domain
rules:
  - name: UI goes through the application layer
    from: ui                         # module name or glob (lang-*)
    allow: [app]                     # or deny: [...]
    severity: error                  # or warn
    reason: Screens must not reach into persistence directly.
cycles: error                        # error | warn | off
```

Plumbline's own [`architecture.yml`](architecture.yml) is a real example; CI checks it on every PR.

## Coding agents

Add the MCP server (this repo's [`.mcp.json`](.mcp.json) does it for Claude Code here):

```json
{ "mcpServers": { "plumbline": { "command": "plumbline", "args": ["mcp", "-C", "/path/to/repo"] } } }
```

Tools: `get_architecture`, `can_import`, `check_rules`, `get_dsm`, `who_depends_on`, `dependencies_of`, `find_cycles`.
The server watches the repo, and applies pending file changes before each answer, so an agent sees the import it just wrote.
[`skill/plumbline/SKILL.md`](skill/plumbline/SKILL.md) tells an agent when to call which tool, with the CLI as fallback.

Both rely on the agent choosing to call Plumbline. To guarantee a check, this repo also wires a Claude Code
`PostToolUse` hook ([`.claude/hooks/plumbline-check.mjs`](.claude/hooks/plumbline-check.mjs), registered in
[`.claude/settings.json`](.claude/settings.json)): after each `Edit`/`Write` of a source file it runs `plumbline check`
against the nearest `architecture.yml` and feeds back the violations caused by that file's imports. The skill is
linked into `.claude/skills/plumbline`. To reuse both in another repo, copy the skill folder and the hook; the hook
uses a `plumbline` on PATH when there is no local build.

## How it works

```
packages/
  core/             parse (web-tree-sitter, WASM) → resolve → module graph → DSM, cycles, rules, watcher
  lang-typescript/  .ts .tsx .js .jsx .mjs .cjs: import/export/require/import(), tsconfig paths, workspace packages
  lang-python/      import / from-import, relative imports, src/ layouts, submodules imported by name
  lang-go/          go.mod module path → package folders
  viz/              DSM → self-contained HTML (page/: the page's HTML, CSS and script, inlined)
  mcp/              MCP server over a live project
  cli/              the plumbline command; wires the languages together (watch: on live-page)
skill/plumbline/    agent skill
examples/           ts-shop, python-shop, go-shop
```

- **Language independence.** A language plugin is a tree-sitter query (`queries/imports.scm`), a resolver and a list of config files
  (`LanguagePlugin` in `packages/core/src/language.ts`). Everything else is shared. Grammars are WASM, so the same
  engine runs in Node, VS Code and a browser.
- **Matrix.** Rows depend on columns; a cell counts import statements. Modules are ordered by declared layers,
  then topologically (cycles found with Tarjan's SCC), so a clean codebase has every mark right of the diagonal.
- **Live page.** `plumbline watch` serves the matrix with [live-page](../live-page), a small shared library for local live
  pages (also meant for the context-treemap and grill-with-ui skills): background start, one server per root, updates
  pushed over server-sent events, takeover of the port when a newer server replaces it, idle shutdown. A background server restarts itself after
  a rebuild of Plumbline (its key is a hash of the built packages), and open pages reload. Until live-page
  is published it is linked from `../live-page` (`packages/cli/package.json`).
- **Incremental.** Each file's imports are cached with a content hash. A save re-parses that one file and re-resolves
  its imports (about 1 ms). Adding or deleting a file re-resolves all imports without re-parsing, since it can change what
  other imports point to; changing `architecture.yml`, `tsconfig.json`, `go.mod` and similar files does the same.
  Watch events are debounced (150 ms) so a `git checkout` becomes one batch.

### Known limits

Tree-sitter sees syntax only: dependency injection, reflection and string-built imports are invisible, and
re-exports through barrel files count as a dependency on the barrel. TypeScript `node_modules` and Python
site-packages are treated as external. LSP enrichment (symbol-level weights) is planned for the VS Code extension.

## Roadmap

1. VS Code extension: hosts the core, renders the matrix in a webview, jump to code, LSP-weighted cells, registers the MCP server.
2. More languages (Java, C#, Rust) as plugins.
3. Team tier: history and trends, PR comments, multi-repo views.

## Development

```sh
pnpm install
pnpm test          # builds, then runs vitest
pnpm check:self    # Plumbline checks its own architecture
```
