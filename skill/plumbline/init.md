# Initialize the intended architecture

When the user invokes the skill with `init`, use architectural judgment to draft an `architecture.yml` for the project.
Plumbline can scan the codebase even before a configuration exists.

First look for an active architecture file: `get_architecture`, or `architecture.yml`, `architecture.yaml`,
`plumbline.yml` and `plumbline.yaml` in the project root. If there is one, this is a revision: present the proposed
changes and get approval before you modify it. A file with `TODO` responsibilities is an unfinished `plumbline init`
draft: treat its order as a guess, and replace every TODO.

Then gather what the layers should say. Code that exists already: "Existing codebase". No code yet: "New project".

## Existing codebase

The dependency graph shows what the code does now, not what was intended. Read both the graph and the code.

1. Read the architecture documentation, conventions (`README`, `AGENTS.md`, `CLAUDE.md`, decision records) and package
   manifests. Intent written down there outweighs what the imports suggest.
2. Get the structure: `get_dsm`, or `plumbline scan --json`. Choose the paths to declare: the folders that people on the
   project would name as its parts. Go a level deeper where one folder holds several parts (`src/features`), and name a
   single file only when it has a role of its own (an entry point, an adapter).
3. For each path, find its responsibility in the code: read its entry point and one or two representative files, and
   check who uses it and what it uses (`who_depends_on` and `dependencies_of`, or `plumbline deps`). Say what belongs
   there and, where it matters, what doesn't, specifically enough to decide where new code goes: `Pure business rules, no I/O.`,
   not `Domain code.` or the folder's name again. When a path does several unrelated things, say so to the user instead
   of writing a vague sentence over it.
4. Order the layers from consumers to their dependencies. Where most imports between two paths point one way, the few
   that point back are likely violations: keep the order and let them be reported. Inspect cycles (`find_cycles`) the
   same way. Group modules as `siblings` when they are independent by intent, not only because nothing imports across
   them yet.
5. Account for every source folder. A folder that no layer names is not checked: declare it, exclude it, or tell the
   user that it is left out. `plumbline check` warns about the ones you missed (`unlisted`).

## New project

Use the user's requirements and planned paths, which can be declared before the folders or files exist. Take each
responsibility from what the user says the part is for.

## Write the draft

- Each layer is a mapping with a `path` and its `responsibility`; `siblings` lists such mappings. Both keys are
  required for every path, siblings included. A layer path is a folder or a file, never a glob: list each path.
- When parts of the project stand beside each other (an application, and the scripts and config around it) and may use
  each other both ways, use `groups` instead of `layers`: each has a `name` and its own `layers`. Only rules and the
  cycle check limit imports between groups, so prefer one stack of layers when it fits.
- Start with the schema comment `plumbline init` writes on its first line (`# yaml-language-server: $schema=...`) and
  `version: 1`. Unknown keys are errors, so check the key names if validation fails.
- Add targeted `allow` or `deny` rules only where layers cannot express an intended boundary, with a reason for each.
  Rules may use globs.
- Ask the user about significant choices that the code and documentation leave open. Don't guess a responsibility that
  the code doesn't make clear: ask.

```yaml
layers:
  - path: src/app
    responsibility: Use cases; wires the adapters into the features.
  - siblings:
      - path: src/billing
        responsibility: Invoices, tariffs and payment terms.
      - path: src/shipping
        responsibility: Parcels, rates and dispatch.
  - path: src/domain
    responsibility: Pure business rules, no I/O.
cycles: warn
```

## Validate and report

1. Validate with `plumbline check -c <draft-file> --format json`, using a temporary YAML file outside the project root.
   Review the violations and redundant-rule hints. Keep deliberate constraints even when the existing code violates them;
   don't reorder layers only to make violations disappear. Many violations between the same two paths do suggest that
   the order is wrong: look again.
2. If no configuration exists, write the validated draft to `architecture.yml` and run `check_rules` or `plumbline check`.
3. Summarize for the user's review: the layers and why they are in that order, the explicit rules, the responsibilities
   you are least sure of, folders left out, and the existing violations with file and line evidence. Don't fix those
   violations unasked.
4. If the project's `AGENTS.md` or `CLAUDE.md` does not mention Plumbline yet, offer to add these instructions, so that
   later sessions use the architecture. Add them only when the user agrees, to the file the project already uses
   (`AGENTS.md` when it has neither), and leave the rest of that file alone. Don't copy the layers into it: a copy drifts.

```markdown
Use the Plumbline skill for structural changes and cross-folder imports.
Before creating a file, read architecture.yml and put it in the path whose `responsibility` fits; if none fits, ask.
Check can_import before adding a cross-folder import, and run check_rules after editing.
Use the equivalent Plumbline CLI commands when MCP is unavailable.
```

The CLI `plumbline init` remains available for a quick heuristic starter based on the current dependency order. It
cannot know responsibilities, so it writes a TODO for each.
