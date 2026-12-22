# Plumbline

See your codebase's dependencies, catch architecture violations as you edit, and give coding agents the rules they need to work within your architecture. Plumbline brings a live dependency structure matrix (DSM) and architecture checks directly into VS Code.

[VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=appcraft-nl.plumbline-vscode) · [Source code](https://github.com/appcraft-nl/plumbline)

## Features

- **Live dependency matrix.** Explore dependencies between folders and files as you edit. Expand layers, select cells to inspect imports, and jump straight to the source. The matrix follows the active editor's file.
- **Architecture guardrails.** Declare layers and dependency rules in `architecture.yml`. Violations appear in the matrix and VS Code's Problems panel, with the offending imports and suggested fixes.
- **Find dependency cycles.** See which imports close a cycle and which dependencies to remove. Detect potential workarounds such as copied or re-exported symbols.
- **Weigh by actual usage.** Switch between import counts and symbol references measured by your installed VS Code language extensions.
- **Built-in MCP server.** Coding agents in VS Code can inspect the architecture, check proposed imports and find violations without a separate CLI installation or MCP configuration.

## Getting started

1. Install **Plumbline** from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=appcraft-nl.plumbline-vscode) or search for `appcraft-nl.plumbline-vscode` in the Extensions view. Requires VS Code 1.151 or later.
2. Open a workspace and place an `architecture.yml` file at the root of your project. For example, for a layered application:

   ```yaml
   # yaml-language-server: $schema=https://raw.githubusercontent.com/appcraft-nl/plumbline/main/packages/core/architecture.schema.json
   layers:
     - path: src/ui
       responsibility: Screens and user interaction.
     - path: src/app
       responsibility: Application use cases.
     - path: src/domain
       responsibility: Pure business rules.
   rules:
     - name: UI goes through the application layer
       from: src/ui
       allow: [src/app]
       reason: Screens must go through application use cases.
   cycles: warn
   ```

   Layers may depend on the layers below them. The additional rule requires UI code to go through the application layer. Adapt the paths and rules to your project, or start with [an agent-assisted setup](https://github.com/appcraft-nl/plumbline/blob/main/docs/coding-agents.md#adopt-plumbline-in-an-existing-codebase).
3. Open the Command Palette and run **Plumbline: Show Dependency Matrix**. The matrix opens beside your editor and updates on changes. If a workspace contains several Plumbline projects, choose the one to explore.

Check the Problems panel to navigate directly to violating imports. Commit the architecture file so everyone on the project uses the same rules.

## Supported languages

TypeScript, JavaScript, Python, Go, Java, C#, Rust, PHP and Ruby. Plumbline uses tree-sitter for dependency analysis. Reference counts depend on the installed language extensions. See [known limits](https://github.com/appcraft-nl/plumbline/blob/main/docs/how-it-works.md#known-limits).

## Use the same architecture everywhere

The VS Code extension, CLI and coding-agent integrations share the same analysis engine and architecture file.

- **CI:** Run `plumbline check` to fail a build on architecture errors. Use `--format github` for GitHub Actions annotations.
- **Coding agents:** Use MCP to query `can_import` before adding a dependency and `check_rules` after making changes. Plumbline also provides skills and automatic edit hooks for Codex and Claude Code.
- **Other editors:** Use `plumbline watch` to open a live interactive dependency matrix in your browser.

## Documentation

- [Architecture configuration](https://github.com/appcraft-nl/plumbline/blob/main/docs/architecture.md) — layers, rules, cycles and suggested fixes.
- [CLI and CI](https://github.com/appcraft-nl/plumbline/blob/main/docs/cli.md) — installation, commands and reports.
- [Coding agents](https://github.com/appcraft-nl/plumbline/blob/main/docs/coding-agents.md) — skills, MCP, adopting an architecture and automatic checks.
- [Breaking dependency cycles and unwanted dependencies](https://github.com/appcraft-nl/plumbline/blob/main/docs/breaking-dependencies.md) — refactoring techniques.
- [How Plumbline works](https://github.com/appcraft-nl/plumbline/blob/main/docs/how-it-works.md) — dependency analysis, matrix behavior and known limits.
- [Development](https://github.com/appcraft-nl/plumbline/blob/main/docs/development.md) — building, testing and installing from source, and the roadmap.

## License

[MIT](https://github.com/appcraft-nl/plumbline/blob/main/LICENSE).
