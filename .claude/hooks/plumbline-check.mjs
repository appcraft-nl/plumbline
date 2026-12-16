#!/usr/bin/env node
// Claude Code PostToolUse hook: after an Edit/Write, run `plumbline check` for the
// nearest architecture.yml and report violations caused by imports in the edited file.
// Silent (exit 0, no output) when there is nothing to report or Plumbline can't run.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go']);

const input = JSON.parse(readFileSync(0, 'utf8'));
const projectDir = resolve(process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd());
const filePath = input.tool_input?.file_path;
if (!filePath || !SOURCE_EXTENSIONS.has(extname(filePath))) process.exit(0);
const file = isAbsolute(filePath) ? filePath : resolve(input.cwd ?? projectDir, filePath);

const root = findArchitectureRoot(dirname(file), projectDir);
if (!root) process.exit(0);

const cli = findCli();
if (!cli) process.exit(0);
const run = spawnSync(cli.command, [...cli.args, 'check', '--format', 'json', '-C', root], { encoding: 'utf8' });
let report;
try {
  report = JSON.parse(run.stdout);
} catch {
  process.exit(0); // not a check result (build missing, crash): don't get in the way of editing
}

const rel = relative(root, file).split(sep).join('/');
const own = report.violations.filter((v) => v.edges.some((e) => e.from === rel));
if (own.length === 0) process.exit(0);

const lines = own.map((v) => {
  const where = v.edges.filter((e) => e.from === rel).map((e) => `${e.from}:${e.line} imports '${e.specifier}'`);
  return `- [${v.severity}] ${v.message}${v.reason ? ` (${v.reason})` : ''}\n  ${where.join('\n  ')}`;
});
console.log(
  JSON.stringify({
    decision: 'block',
    reason:
      `Plumbline: ${rel} has imports that break ${relative(projectDir, join(root, 'architecture.yml')) || 'architecture.yml'}:\n` +
      `${lines.join('\n')}\n` +
      'Fix the ones this edit introduced (see the plumbline skill for how); mention pre-existing ones instead of fixing them unasked. ' +
      'Do not edit architecture.yml to make them pass unless the user asks.',
  }),
);

/** Nearest directory at or above `dir` (but not above `stop`) that holds an architecture.yml. */
function findArchitectureRoot(dir, stop) {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, 'architecture.yml'))) return d;
    if (d === stop || dirname(d) === d || !d.startsWith(stop)) return undefined;
  }
}

/** This repo's own build if present, else a `plumbline` on PATH. */
function findCli() {
  const local = fileURLToPath(new URL('../../packages/cli/dist/bin.js', import.meta.url));
  if (existsSync(local)) return { command: process.execPath, args: [local] };
  const probe = spawnSync('plumbline', ['--version'], { encoding: 'utf8' });
  return probe.status === 0 ? { command: 'plumbline', args: [] } : undefined;
}
