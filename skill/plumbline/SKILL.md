---
name: plumbline
description: Keep code inside the repo's declared architecture. Use before adding imports across folders or modules, when moving or creating files, when asked about dependencies, layering, cycles or coupling, or to produce a dependency matrix (DSM) report.
argument-hint: "[live | stop]"
---

# Plumbline: architecture guardrails

`architecture.yml` declares the intended layers, modules and rules, each with a reason. Plumbline checks the real
imports against it (TypeScript/JavaScript, Python, Go). Use the Plumbline MCP tools when they are available,
otherwise the CLI commands below.

## Workflow

1. **Before structural work**, read the layers and rules once (`get_architecture`, or `architecture.yml` itself).
2. **Before an import into another folder or module**, ask `can_import` (the importing file may not exist yet).
   - Not allowed: don't write it. Follow the `advice`: put the code in a module that may depend on the target,
     move the shared piece down a layer, or invert the dependency (interface below, implementation above).
     If none fits, ask the user. Never edit `architecture.yml` to make a change pass unless the user asks.
   - `wouldCreateCycle`: allowed, but prefer a design without the cycle.
3. **Before changing a shared file**, check its impact with `who_depends_on`.
4. **After editing**, run `check_rules` (a hook may already report violations after each edit). Fix violations
   your change introduced; mention pre-existing ones, don't fix them unasked.

## Live matrix for the user

When the user wants to see the dependency matrix, or runs `/plumbline live`: run `plumbline watch --detach`. It starts
a background server for this repo (or reuses the running one), opens the matrix in the browser, prints its URL and a
one-line summary, and returns. The page updates on every save. Give the user the URL and the summary; don't open the
page yourself. `/plumbline stop` runs `plumbline watch --stop`; otherwise the server stops 10 minutes after the last
page closes. Add `--no-open` when there is no browser (a remote or headless machine).

## CLI (no MCP server)

From the repo root; `npx plumbline` if it is not on PATH.

| Need | Command |
| --- | --- |
| Can A import B? (exit 1 = no) | `plumbline can-import <from> <to>` |
| Violations (exit 1 on errors) | `plumbline check` (`--format json` for machine output) |
| Who depends on X / what X uses | `plumbline deps <file-or-module>` / `... --out` |
| Module overview | `plumbline scan` |
| Live matrix for a human | `plumbline watch --detach` (see above) |
| Matrix snapshot as one HTML file | `plumbline report -o plumbline-report.html` |
| No `architecture.yml` yet | `plumbline init`, then ask the user to review the layers |

## Reading a dependency matrix (DSM)

Rows depend on columns; a cell counts imports. Dependencies should sit right of the diagonal: a mark left of it
points against the intended direction. Red marks break a rule, amber marks are cycles or warnings. When reporting,
share the HTML report and name the worst violations with their file:line evidence.
