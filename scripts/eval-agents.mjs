// The coding agents scripts/eval-fixes.mjs can run, one entry per CLI: how to start it on a prompt in a folder with the
// Plumbline MCP server, and which models it used. Each runs unattended, may edit files and run commands, and is kept
// from the user's own setup (instructions, skills, plugins, MCP servers) as far as its CLI allows, so that results
// depend on Plumbline and the model only.
import { spawnSync } from 'node:child_process';

/** The models a transcript names: Copilot and Claude Code print them, Codex does not. */
const modelsIn = (transcript) => [...new Set([...transcript.matchAll(/"model":"([^"]+)"/g)].map((m) => m[1]))];

// `instructions` is the file each reads a project's instructions from.
const AGENTS = {
  // `auto` lets Copilot route each prompt: on a free plan the only choice.
  copilot: {
    model: 'auto',
    instructions: 'AGENTS.md',
    args: ({ prompt, model, dir, mcp }) => [
      '-p', prompt, '--output-format', 'json', '--model', model, '-C', dir,
      '--allow-all-tools', '--no-ask-user', '--no-auto-update', '--disable-builtin-mcps', '--deny-tool', 'shell(git push)',
      '--additional-mcp-config', JSON.stringify({ mcpServers: { plumbline: { type: 'local', ...mcp, tools: ['*'] } } }),
    ],
  },
  // `haiku` and `sonnet` are Claude Code's names for the latest of each. Leaving `user` out of the setting sources also
  // leaves out ~/.claude/CLAUDE.md, hooks and plugins; dontAsk denies every tool that is not allowed here.
  claude: {
    model: 'haiku',
    instructions: 'CLAUDE.md',
    args: ({ prompt, model, mcp }) => [
      '-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', model, '--no-session-persistence',
      '--setting-sources', 'project', '--disable-slash-commands', '--strict-mcp-config',
      '--mcp-config', JSON.stringify({ mcpServers: { plumbline: mcp } }),
      '--permission-mode', 'dontAsk', '--allowedTools', 'Bash', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'mcp__plumbline',
      '--disallowedTools', 'Bash(git push *)',
    ],
  },
  // Codex still reads ~/.codex/AGENTS.md: it has no option against that (see evals/README.md).
  codex: {
    model: 'luna',
    instructions: 'AGENTS.md',
    aliases: { luna: 'gpt-6-luna', terra: 'gpt-6.1-terra' },
    args: ({ prompt, model, dir, mcp }) => [
      'exec', prompt, '-m', model, '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '-s', 'workspace-write', '-C', dir,
      ...[
        'approval_policy="never"', 'skills.include_instructions=false',
        `mcp_servers.plumbline.command=${JSON.stringify(mcp.command)}`, `mcp_servers.plumbline.args=${JSON.stringify(mcp.args)}`,
        'mcp_servers.plumbline.default_tools_approval_mode="approve"', // exec refuses MCP calls that need approval
      ].flatMap((setting) => ['-c', setting]),
    ],
  },
};

/** An agent by name, with its default model unless one is given, the model's full name and its instructions file. */
export function pickAgent(name, model) {
  const agent = AGENTS[name];
  if (!agent) throw new Error(`Unknown agent: ${name} (known: ${Object.keys(AGENTS).join(', ')})`);
  const asked = model ?? agent.model;
  return { name, model: agent.aliases?.[asked] ?? asked, instructions: agent.instructions };
}

/**
 * Runs an agent on a prompt in `dir`. `tools` is a folder with the `plumbline` command under test: first on the PATH,
 * and the zsh startup folder too, since agents run commands in a login shell whose user files may put another first.
 */
export function runAgent({ name, model }, { prompt, dir, bin, tools }) {
  const run = spawnSync(name, AGENTS[name].args({ prompt, model, dir, mcp: { command: 'node', args: [bin, 'mcp', '-C', dir] } }), {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${tools}:${process.env.PATH}`, ZDOTDIR: tools },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 15 * 60_000,
    maxBuffer: 256 * 1024 * 1024, // transcripts pass 1 MiB, spawnSync's default, which kills the agent
  });
  const transcript = run.stdout ?? '';
  const named = modelsIn(transcript);
  return {
    exit: run.status,
    transcript,
    stderr: run.stderr || (run.error ? String(run.error) : ''),
    models: named.length || name !== 'codex' ? named : [model],
  };
}
