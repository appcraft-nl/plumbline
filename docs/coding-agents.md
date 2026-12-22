# Coding agents

## Install the skill

Plumbline has marketplaces for both agents, with the same skill bundled in each plugin. Build and install the
Plumbline CLI using the [CLI installation guide](cli.md#install-the-cli). The MCP server can also be configured for each project.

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

To install from a local checkout, substitute its absolute path for `appcraft-nl/plumbline` in the marketplace
command. Start a new agent session after installing. Invoke `$plumbline:plumbline` in Codex or
`/plumbline:plumbline` in Claude Code, with `init`, `check`, `live` or `stop` as the argument. `check` reports every
violation with its evidence and a concrete fix, without changing files; add a path to limit it to that file or folder.

## Adopt Plumbline in an existing codebase

1. Open a coding agent in the root of your project and run `$plumbline:plumbline init` (Codex) or
   `/plumbline:plumbline init` (Claude Code). The agent examines the code, proposes intentional layers and rules,
   writes down what each path is responsible for, and validates them against real imports before writing `architecture.yml`. If the file already exists, the agent
   reviews it and proposes changes for approval.
2. Review the configuration and the initial violations. Existing dependencies that break the intended architecture
   can be addressed during subsequent work.
3. Run `$plumbline:plumbline live` or `/plumbline:plumbline live` to explore the live matrix while editing.

For a CLI-only setup, run the following from the project root. Skip `init` if you already have an architecture file.

```sh
plumbline scan                 # works before architecture.yml exists
plumbline init                 # heuristic starter (alternative to agent-driven init); replace each TODO
plumbline check
plumbline watch --detach
```

## Start a new codebase

Open the agent in the new project root and invoke the same `init` skill with a description of the application,
its planned modules and preferred architecture. For example:

```text
$plumbline:plumbline init Design the architecture for a new TypeScript app with UI, application,
domain and infrastructure folders. Keep domain logic independent of the UI and infrastructure.
```

In Claude Code, use `/plumbline:plumbline init` with the same description. Review the proposed `architecture.yml`
and commit it with the project. Its declared paths may refer to folders and files that have yet to be created.
Use the live matrix and run `plumbline check` as you add code.

## Keep agents using the architecture

Add these instructions to your project's `AGENTS.md` or `CLAUDE.md` so the workflow applies to future tasks:

```markdown
Use the Plumbline skill for structural changes and cross-folder imports.
Before creating a file, read architecture.yml and put it in the path whose `responsibility` fits; if none fits, ask.
Check can_import before adding a cross-folder import, and run check_rules after editing.
Use the equivalent Plumbline CLI commands when MCP is unavailable.
```

The `init` skill offers to add them for you. Point to `architecture.yml` rather than copying its layers here: a copy
drifts. The line about new files matters because Plumbline cannot report code in the wrong path when all its imports
are allowed.

Commit `architecture.yml` and run `plumbline check` in CI once the CLI is installed there.
Use `plumbline check --format github` for GitHub Actions annotations.

## MCP

MCP is optional because the skill also supports the CLI. Configure it for the target project to give the agent
direct access to live dependencies and rules.

**Codex** — add to `.codex/config.toml` in a trusted project:

```toml
[mcp_servers.plumbline]
command = "plumbline"
args = ["mcp", "-C", "/absolute/path/to/your/project"]
```

**Claude Code** — add to the project's `.mcp.json` (this repo's [`.mcp.json`](../.mcp.json) is an example):

```json
{ "mcpServers": { "plumbline": { "command": "plumbline", "args": ["mcp", "-C", "/absolute/path/to/your/project"] } } }
```

Replace the example path with the absolute path to the target repository and restart the agent.

**VS Code** — with the Plumbline extension installed (see the [extension guide](../packages/vscode/README.md)), agents in VS Code get a
`Plumbline: <folder>` server for every folder with an architecture file, without an `.mcp.json` or anything on PATH.

Tools: `get_architecture`, `can_import`, `check_rules`, `get_dsm`, `who_depends_on`, `dependencies_of`, `find_cycles`.
The server watches the repo, and applies pending file changes before each answer, so an agent sees the import it just wrote.
[`skill/plumbline/SKILL.md`](../skill/plumbline/SKILL.md) tells an agent when to call which tool, with the CLI as fallback. The `init` and `check`
workflows live in `init.md` and `check.md` beside it, so they load only when used.

## Automatic architecture checks with hooks

The built-in `plumbline hook` command works with both Codex and Claude Code `PostToolUse` hooks. It reads the edit event
from stdin, finds the nearest architecture configuration for each edited source file, and returns violations involving
those files as feedback to the agent. The implementation uses Node.js, so no Bash or separate hook script is needed.
It keeps parse results in the temp folder (`plumbline-parse-*.json`, one per project), so each run parses only the
files that changed since the last one.

With `plumbline` on PATH, add or merge the same configuration into `.codex/hooks.json` for Codex or
`.claude/settings.json` for Claude Code:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          {
            "type": "command",
            "command": "plumbline hook",
            "timeout": 30
          }
        ]
      }
    ]
  }
}
```

Start the agent in the target project after configuring the hook. In a trusted Codex project, review and enable it using
`/hooks`. Codex maps the `Edit` and `Write` matchers to its `apply_patch` tool, including multi-file patches.
See the [Codex hook documentation](https://learn.chatgpt.com/docs/hooks) and [Claude Code hook documentation](https://code.claude.com/docs/en/hooks).
The hook uses Claude's project directory or Codex's Git root (falling back to its working directory) and accepts
`-C <root>` to set the boundary explicitly. It discovers the Git root directly from the filesystem.

The hook stays silent on clean edits and returns JSON feedback for violations, including their reasons, offending imports, fixes
and what not to do, marked `introduced` or `existing` in a Git work tree. It also reports the imports an edited file passes
on by re-exporting them, and look-alikes the edited file exports or imports.
The edit has already occurred when feedback is delivered. The agent can correct newly introduced violations and report
existing ones. Keep `plumbline check` in CI to catch violations from all changes, including shell commands and manual edits.

This repo's [`.claude/settings.json`](../.claude/settings.json) invokes its local build directly through Node.js. Claude Code
also supports this executable-and-arguments form in other projects if the CLI has not been linked onto PATH:

```json
{
  "type": "command",
  "command": "node",
  "args": ["/absolute/path/to/plumbline/packages/cli/dist/bin.js", "hook"]
}
```

For local skill development, create a symlink from `.claude/skills/plumbline` or `.agents/skills/plumbline` to
`../../skill/plumbline` (these links are gitignored).
