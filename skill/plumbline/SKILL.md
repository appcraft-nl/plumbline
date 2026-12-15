---
name: plumbline
description: Keep code inside the repo's declared architecture. Use before adding imports across folders or modules, when moving or creating files, when asked about dependencies, layering, cycles or coupling, or to produce a dependency matrix (DSM) report.
---

# Plumbline: architecture guardrails

The repo's intended architecture lives in `architecture.yml` (layers, modules, rules with reasons).
Plumbline checks real imports against it, for every language it supports (TypeScript/JavaScript, Python, Go).

## Use the MCP tools when they are available

If tools named `can_import`, `check_rules`, `get_architecture`, `get_dsm`, `who_depends_on`,
`dependencies_of` and `find_cycles` are available, use them; they stay live while you edit files.

1. **Before structural work**, call `get_architecture` once and follow its layers and rules.
2. **Before writing an import** that reaches into another folder or module, call
   `can_import` with the file you are editing (it may not exist yet) and the file or module you want to import.
   - `allowed: false`: do not write it. Follow the `advice`: put the code in a module that may depend on the
     target, move the shared piece down a layer, or invert the dependency (define an interface in the lower
     module and implement it above). If none fits, stop and ask the user; never edit `architecture.yml` to
     make your change pass unless the user asks.
   - `wouldCreateCycle`: allowed by rules but closes a cycle; prefer a design without it.
3. **Before changing a shared file**, call `who_depends_on` to see the impact.
4. **After editing**, call `check_rules`. Fix any violation your change introduced before you finish.
   Violations that existed before your change: mention them, don't fix them unasked.

## Without the MCP server: the CLI

Run from the repo root (`plumbline` is the CLI from this project; use `npx plumbline` if it is not on PATH):

| Need | Command |
| --- | --- |
| Can A import B? (exit 1 = no) | `plumbline can-import <from> <to>` |
| All violations (exit 1 on errors) | `plumbline check` (`--json` for machine output) |
| Who depends on X | `plumbline deps <file-or-module>` (`--out` for what X depends on) |
| Module overview | `plumbline scan` |
| Interactive matrix for a human | `plumbline report -o plumbline-report.html` |
| No `architecture.yml` yet | `plumbline init`, then ask the user to review the layers |

## Reading a dependency matrix (DSM)

Rows depend on columns; the number is how many imports. Modules are ordered so dependencies point right of the
diagonal. A mark left of the diagonal points against the intended direction; red marks break a rule;
amber marks are cycles or warnings. When reporting to the user, share the HTML report and name the
worst violations with their file:line evidence.
