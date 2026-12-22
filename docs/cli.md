# Command-line interface

## Install the CLI

Requires Node.js 22.12+ (22.x), 24.x, or 26+ and pnpm. Clone Plumbline once, build it, and make the CLI available on your PATH.

```sh
git clone https://github.com/appcraft-nl/plumbline.git
cd plumbline
pnpm install && pnpm build
(cd packages/cli && npm link)
plumbline --version
```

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
| `plumbline check [--format text\|json\|github] [--strict]` | Violations and look-alikes, each with a suggested fix and what not to do, and a warning for each source folder in no layer. Exits 1 on errors (and warnings with `--strict`). `--json` is shorthand for `--format json` |
| `plumbline report [-o file]` | Self-contained interactive HTML matrix |
| `plumbline watch [-p port] [--open]` | Incremental re-analysis on save, live matrix served locally, new and fixed violations in the terminal |
| `plumbline watch --detach [--no-open]` / `--stop` | Background server, one per root (reused for the same configuration and build), opening the browser by default; stops 10 minutes after the last page closes |
| `plumbline deps <target> [--out] [--json]` | Imports into a file or folder from elsewhere, or imports out of it with `--out` |
| `plumbline can-import <from> <to> [--names a,b] [--json]` | May `from` import `to`? Works for files that don't exist yet. With `--names`, names `to` re-exports are checked against the files that define them; without, it says which re-exported names `from` may not import. Exits 1 when disallowed |
| `plumbline init` | Heuristic starter `architecture.yml` using the current folder structure and dependency order, with a TODO for each `responsibility` |
| `plumbline hook` | Read a Codex or Claude Code `PostToolUse` edit event on stdin and return architecture violations as feedback |
| `plumbline mcp` | MCP server on stdio |

All commands take `-C <root>` and `-c <architecture file>`.

Use `plumbline check --format github` in GitHub Actions to annotate violations. See [architecture configuration](architecture.md) for rule definitions.
