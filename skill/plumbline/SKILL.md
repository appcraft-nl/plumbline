---
name: plumbline
description: "Architecture guardrails for architecture.yml. Use before adding an import across folders, moving or creating files, after structural edits, or for questions about dependencies, layering, cycles or coupling. Args: init (draft the architecture), check [path] (violations with fixes), live / stop (dependency matrix)."
argument-hint: "[init | check [path] | live | stop]"
---

# Plumbline: architecture guardrails

When the user invokes the skill without arguments or an accompanying task, reply with the usage below and end the turn without running a command. If installed as a plugin, the invocation may be namespaced (for example, `/plumbline:plumbline`). Interpret its arguments in the same way. If the invocation accompanies a task, use the workflow for that task.

```text
$plumbline init          Analyze the codebase and draft its intended architecture.
$plumbline check [path]  Report the architecture violations and how to fix each one.
$plumbline live          Open the live dependency matrix in your browser.
$plumbline stop          Stop the live matrix server.
```

`architecture.yml` declares the intended layers and rules by folder path, each rule with a reason. Plumbline checks the real
imports against it (TypeScript/JavaScript, Python, Go, Java, C#, Rust, PHP, Ruby). Use the Plumbline MCP tools when they
are available, otherwise the CLI commands below.

Use this workflow for cross-folder imports, file moves or creation, and questions about dependencies, layering, cycles,
or coupling.

## Arguments

- `init`: read [init.md](init.md) and follow it to draft or revise `architecture.yml`.
- `check [path]`: read [check.md](check.md) and follow it to report the violations and how to fix them.
- `live` / `stop`: see the live matrix section.

## Workflow

1. **Before structural work**, read the layers and rules once (`get_architecture`, or `architecture.yml` itself).
   A path's `responsibility` says what belongs there: put new code where it fits.
2. **Before an import into another folder**, ask `can_import` with file or folder paths (the importing file may not exist yet).
   - If the tool blocks the import, follow each violation's `fix`. Put the code at a path that may depend on the target,
     move the shared piece down a layer if it is pure (no I/O, no imports that would have to move with it), or invert
     the dependency: declare what the lower path needs there, implement it above, and pass it in from a layer above both.
     Never do what its `avoid` list names: re-exporting the target from an allowed path or copying it there only hides
     the dependency, and Plumbline follows re-exports and reports copies as `lookalikes`.
     If none fits, ask the user. Never edit `architecture.yml` to make a change pass unless the user asks.
   - `wouldCreateCycle` gives the return path. Cycles warn by default. Use `allowed` for the decision under the repository's settings.
3. **Before changing a shared file**, check its impact with `who_depends_on`.
4. **After editing**, run `check_rules` (a hook may already report violations after each edit). Fix violations
   marked `origin: "introduced"`, and only their `introducedImports`; report those marked `existing` and never fix them
   unasked, however easy. Without a mark (no Git history to compare with), fix only what your own edits added.
   A violation with a `technique` says how to fix it: do what its `fix` says, with that technique. A `design-decision`
   is the user's to make: ask instead of changing code.
   When `unlisted` names a folder you created, ask the user which layer it belongs in: `architecture.yml` is theirs.
   Treat `lookalikes` from your change like violations: call the original from code in an allowed path, don't copy it.

Both Codex and Claude Code can run the built-in `plumbline hook` command as a `PostToolUse` hook with an
`Edit|Write` matcher. It provides automatic architecture feedback without a separate script. See the README
in the Plumbline source checkout for setup.

## Live matrix for the user

When the user wants to see the dependency matrix, or invokes the skill with `live`, run
`plumbline watch --detach`. It starts or reuses a background server for this repo, opens the matrix in the browser,
prints its URL and a one-line summary, and returns. The page updates on every save. Give the user the URL and summary.
Let the CLI handle opening the browser.
When the user invokes the skill with `stop`, run `plumbline watch --stop`. Otherwise the server stops 10 minutes after the
last page closes. Add `--no-open` when there is no browser (a remote or headless machine).

## CLI (no MCP server)

From the repo root; `npx plumbline` if it is not on PATH.

| Need | Command |
| --- | --- |
| Can A import B? (exit 1 = no) | `plumbline can-import <from> <to>` |
| Violations with a fix each (exit 1 on errors) | `plumbline check` (`--format json` for machine output) |
| Who depends on X / what X uses | `plumbline deps <file-or-folder>` / `... --out` |
| Folder and file overview | `plumbline scan` |
| Live matrix for a human | `plumbline watch --detach` (see above) |
| Matrix snapshot as one HTML file | `plumbline report -o plumbline-report.html` |
| No `architecture.yml` yet | Follow [init.md](init.md), or use `plumbline init` for a heuristic starter |

## Reading a dependency matrix (DSM)

Columns depend on rows. A cell counts imports between sibling paths. Open folders to see their files and subfolders,
and select a cell to see the imports and their file and line evidence. The page remembers open folders per project.
Red cells show errors, amber cells show warnings, and amber borders mark sibling cycles. A cycle violation names the
imports to remove to break it (`breakAt`); fix those, not the other imports in the loop. With `causedBy`, those
imports are errors of their own: fixing the errors breaks the cycle, so report it with them. When reporting, share the
HTML report and name the most severe violations with their file and line evidence.
