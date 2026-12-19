---
name: plumbline
description: "init | live | stop — Architecture design, dependency matrix and architecture checks"
argument-hint: "[init | live | stop]"
---

# Plumbline: architecture guardrails

When the user invokes the skill without arguments or an accompanying task, reply with the usage below and end the turn without running a command. If installed as a plugin, the invocation may be namespaced (for example, `/plumbline:plumbline`). Interpret its arguments in the same way. If the invocation accompanies a task, use the workflow for that task.

```text
$plumbline init  Analyze the codebase and draft its intended architecture.
$plumbline live  Open the live dependency matrix in your browser.
$plumbline stop  Stop the live matrix server.
```

`architecture.yml` declares the intended layers and rules by folder path, each rule with a reason. Plumbline checks the real
imports against it (TypeScript/JavaScript, Python, Go, Java, C#, Rust, PHP, Ruby). Use the Plumbline MCP tools when they
are available, otherwise the CLI commands below.

Use this workflow for cross-folder imports, file moves or creation, and questions about dependencies, layering, cycles,
or coupling.

## Workflow

1. **Before structural work**, read the layers and rules once (`get_architecture`, or `architecture.yml` itself).
2. **Before an import into another folder**, ask `can_import` with file or folder paths (the importing file may not exist yet).
   - If the tool blocks the import, follow its advice. Put the code at a path that may depend on the target,
     move the shared piece down a layer, or invert the dependency (interface below, implementation above).
     If none fits, ask the user. Never edit `architecture.yml` to make a change pass unless the user asks.
   - `wouldCreateCycle` gives the return path. Cycles warn by default. Use `allowed` for the decision under the repository's settings.
3. **Before changing a shared file**, check its impact with `who_depends_on`.
4. **After editing**, run `check_rules` (a hook may already report violations after each edit). Fix violations
   your change introduced; mention pre-existing ones, don't fix them unasked.

Both Codex and Claude Code can run the built-in `plumbline hook` command as a `PostToolUse` hook with an
`Edit|Write` matcher. It provides automatic architecture feedback without a separate script. See the README
in the Plumbline source checkout for setup.

## Initialize the intended architecture

When the user invokes the skill with `init`, use architectural judgment to draft an
`architecture.yml` for the project. Plumbline can scan the codebase even before a configuration exists.

1. Read the repository's existing architecture documentation, conventions and configuration. Use `get_architecture`
   to check which architecture file is active, or look for `architecture.yml`, `architecture.yaml`, `plumbline.yml`
   and `plumbline.yaml` in the project root.
2. Inspect the dependency matrix (`get_dsm` or `plumbline scan --json`), representative source files and package
   manifests. Use `dependencies_of`, `who_depends_on` and `find_cycles`, or `plumbline deps` and `plumbline check`,
   to investigate relationships that need clarification. Identify the responsibilities and intended dependency
   directions of the project's actual modules.
3. Draft layers using the existing folder paths or globs. For a new project, use the user's requirements and planned
   paths, which can be declared before the folders or files exist. Order layers from consumers to their dependencies and group
   genuinely independent modules as siblings. Add targeted `allow` or `deny` rules where layers alone cannot express
   an intended boundary, with a reason for each rule. Ask the user about significant architectural choices that the
   code and documentation leave ambiguous. Use the existing dependency graph as evidence and account for undesirable
   dependencies and cycles in the proposed design.
4. Validate the draft with `plumbline check -c <draft-file> --format json`, using a temporary YAML file outside the
   project root. Review the resulting violations and redundant-rule hints. Keep deliberate constraints even when the
   existing code violates them, and explain the violations with file and line evidence.
5. If no configuration exists, write the validated draft to `architecture.yml` and run `check_rules` or `plumbline check`.
   Start a new file with `version: 1` and the schema comment `plumbline init` writes on its first line
   (`# yaml-language-server: $schema=...`). Unknown keys are errors, so check the key names if validation fails.
   If a configuration exists, present the proposed changes and obtain approval before modifying it. Summarize the
   proposed layers, why they belong in that order, the explicit rules and any existing violations for the user's review.

The CLI `plumbline init` remains available for a quick heuristic starter based on the current dependency order.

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
| Violations (exit 1 on errors) | `plumbline check` (`--format json` for machine output) |
| Who depends on X / what X uses | `plumbline deps <file-or-folder>` / `... --out` |
| Folder and file overview | `plumbline scan` |
| Live matrix for a human | `plumbline watch --detach` (see above) |
| Matrix snapshot as one HTML file | `plumbline report -o plumbline-report.html` |
| No `architecture.yml` yet | Follow the agent-driven initialization workflow above, or use `plumbline init` for a heuristic starter |

## Reading a dependency matrix (DSM)

Columns depend on rows. A cell counts imports between sibling paths. Open folders to see their files and subfolders,
and select a cell to see the imports and their file and line evidence. The page remembers open folders per project.
Red cells show errors, amber cells show warnings, and amber borders mark sibling cycles. A cycle violation names the
imports to remove to break it (`breakAt`); fix those, not the other imports in the loop. When reporting, share the
HTML report and name the most severe violations with their file and line evidence.
