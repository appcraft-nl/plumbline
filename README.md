# Plumbline

A live dependency structure matrix (DSM) and architecture guardrail for developers, CI and coding agents.

Plumbline makes a codebase's architecture explicit and checks whether the actual dependencies follow it. Define your intended architecture in `architecture.yml`, with layers, dependency rules and the reasons behind them. Plumbline parses your source code with tree-sitter, resolves imports to project files and checks them against those rules.

The same architecture file works across your editor, terminal, CI pipeline and coding agents.

## What you can do

- **Understand a codebase.** Explore dependencies between files and folders in an interactive matrix. Rows are dependencies, columns are their consumers. Expand folders, inspect individual imports and see where cycles occur.
- **Enforce architectural boundaries.** Define which parts of your application may depend on each other. Get violations with source locations, reasons and concrete refactoring suggestions.
- **Catch architecture drift early.** See violations while editing, check changes in CI and give coding agents access to the rules before they write an import.
- **Refactor with confidence.** Identify dependency cycles, discover the imports that close them and inspect what depends on a file before moving it.

## Getting started

### VS Code

Install [Plumbline from the VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=appcraft-nl.plumbline-vscode), open a project with an `architecture.yml` and run **Plumbline: Show Dependency Matrix** from the Command Palette.

The extension provides a live matrix, navigation to source code, violations in the Problems panel, reference counts from installed language extensions and a built-in MCP server for coding agents. See the [extension guide](packages/vscode/README.md).

### CLI and other editors

Requires Node.js 22.12+ (22.x), 24.x, or 26+ and pnpm. Build and install the command from a checkout:

```sh
git clone https://github.com/appcraft-nl/plumbline.git
cd plumbline
pnpm install && pnpm build
(cd packages/cli && npm link)
plumbline --version
```

Try the included [TypeScript example](examples/ts-shop) from the Plumbline checkout. It contains three deliberate architecture violations.

```sh
plumbline check -C examples/ts-shop
plumbline watch --detach -C examples/ts-shop
```

The live matrix opens in your browser and updates as files change. Run `plumbline watch --stop -C examples/ts-shop` to stop it.

For your own existing codebase, run the following from the project root:

```sh
plumbline scan                 # inspect dependencies before declaring an architecture
plumbline init                 # generate a starter architecture.yml
plumbline check
plumbline watch --detach
```

Review the generated configuration before committing it. You can also use a coding agent to design the architecture based on the existing code and your intentions.

## Define your architecture

An `architecture.yml` for a simple layered application might look like this:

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

Each layer may depend on the layers below it. The additional rule limits UI imports to `src/app`, so a UI component importing directly from `src/domain` triggers a violation. Plumbline also supports independent sibling modules, exclusions, glob patterns (in rules and exclusions), warnings and errors.

Architecture rules describe intent as well as constraints. Every path in `layers` states its `responsibility`, siblings included. Responsibilities help developers and agents determine where new code belongs, and reasons explain why a dependency is forbidden. When Plumbline finds an unwanted dependency, it uses evidence from the code to suggest a fix, such as moving a type or inverting a dependency.

See the [architecture configuration reference](docs/architecture.md) and [Plumbline's own architecture](architecture.yml).

## Coding agents

Plumbline provides skills for Codex and Claude Code, an MCP server and automatic checks after edits. Agents can use `get_architecture` to understand the intended module boundaries, `can_import` to check a proposed import and `check_rules` to check their changes.

After installing the CLI, install the skill in your agent:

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

Open your project in a new agent session and run `$plumbline:plumbline init` in Codex or `/plumbline:plumbline init` in Claude Code. The skill examines the code, proposes layers and rules, and validates them against real imports. Use `check` to review violations or `live` to open the matrix.

See the [coding-agent guide](docs/coding-agents.md) for adopting Plumbline, configuring MCP and enabling edit hooks.

## Continuous integration

Commit `architecture.yml` so developers and agents use the same rules as CI. Once the CLI is installed in your pipeline, run:

```sh
plumbline check                  # exits with status 1 on architecture errors
plumbline check --format github  # emits GitHub Actions annotations
```

Use `--strict` to fail on warnings too. See the [CLI reference](docs/cli.md) for commands, reports and JSON output.

## Supported languages

TypeScript, JavaScript, Python, Go, Java, C#, Rust, PHP and Ruby. Language-specific tree-sitter queries and resolvers feed into a shared dependency graph. Analysis works locally on source files and does not require compiling the project. See [known limits](docs/how-it-works.md#known-limits) for what each language can resolve.

## Documentation

- [VS Code extension](packages/vscode/README.md) — editor features and setup.
- [Architecture configuration](docs/architecture.md) — layers, rules, cycles and suggested fixes.
- [CLI and CI](docs/cli.md) — installation, commands and reports.
- [Coding agents](docs/coding-agents.md) — skills, MCP, adopting an architecture and automatic checks.
- [Breaking dependency cycles and unwanted dependencies](docs/breaking-dependencies.md) — refactoring techniques.
- [How Plumbline works](docs/how-it-works.md) — dependency analysis, matrix behavior and known limits.
- [Development](docs/development.md) — repository setup, building, testing and roadmap.

## Development

```sh
pnpm install
pnpm test
pnpm check:self
```

The repository includes language-specific example projects under [examples](examples) and the [architecture file](architecture.yml) used to check Plumbline itself. See the [development guide](docs/development.md) for building and testing the VS Code extension.

## License

[MIT](LICENSE).
