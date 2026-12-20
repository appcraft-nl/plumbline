# Initialize the intended architecture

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
   genuinely independent modules as `siblings`. Each layer is a mapping: `- path: src/domain`, with a short `responsibility`
   of what belongs there when the code or the user makes it clear (`Pure business rules, no I/O.`). Add targeted `allow` or `deny` rules where layers alone cannot express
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
