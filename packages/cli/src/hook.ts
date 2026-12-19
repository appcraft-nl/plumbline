import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { buildModuleGraph, checkGraph, findConfigFile, relativeInside, toPosix } from '@plumbline/core';
import { parseCacheFor } from './builds.js';
import { defaultPlugins, openProject } from './index.js';

interface HookEvent {
  cwd?: unknown;
  hook_event_name?: unknown;
  tool_name?: unknown;
  tool_input?: { file_path?: unknown; command?: unknown };
}

/** Git worktrees have a .git file rather than a directory. No Git executable is needed. */
function projectRoot(cwd: string): string {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) return cwd;
  }
}

function editedPaths(event: HookEvent): string[] {
  if (event.tool_name === 'apply_patch' && typeof event.tool_input?.command === 'string') {
    return [...event.tool_input.command.matchAll(/^\*\*\* (?:Add File|Update File|Move to): (.+)\r?$/gm)]
      .map((match) => match[1]!);
  }
  if (['Edit', 'Write', 'MultiEdit'].includes(String(event.tool_name)) && typeof event.tool_input?.file_path === 'string') {
    return [event.tool_input.file_path];
  }
  return [];
}

function nearestConfig(file: string, root: string): string | undefined {
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const config = findConfigFile(dir);
    if (config) return config;
    if (dir === root || dirname(dir) === dir) return undefined;
  }
}

/** PostToolUse hook for Codex and Claude Code. Both accept the same JSON feedback on stdout. */
export async function runHook(rootOption?: string, configOption?: string): Promise<number> {
  try {
    const event = JSON.parse(readFileSync(0, 'utf8')) as HookEvent | null;
    if (!event || (event.hook_event_name && event.hook_event_name !== 'PostToolUse')) return 0;
    const cwd = realpathSync(resolve(typeof event.cwd === 'string' ? event.cwd : process.cwd()));
    const claudeRoot = event.tool_name === 'apply_patch' ? undefined : process.env.CLAUDE_PROJECT_DIR;
    const root = realpathSync(resolve(rootOption ?? claudeRoot ?? projectRoot(cwd)));
    const groups = new Map<string, Set<string>>();
    for (const path of editedPaths(event)) {
      let file: string;
      try {
        file = realpathSync(resolve(cwd, path));
      } catch {
        continue; // A removed or moved-away file has no outgoing imports to check.
      }
      if (relativeInside(root, file) === undefined) continue;
      if (!defaultPlugins.some((plugin) => plugin.extensions.includes(extname(file)))) continue;
      const config = configOption ? realpathSync(resolve(configOption)) : nearestConfig(file, root);
      if (!config) continue;
      let files = groups.get(config);
      if (!files) groups.set(config, files = new Set());
      files.add(file);
    }

    const sections: string[] = [];
    for (const [config, files] of groups) {
      const projectRoot = configOption ? root : dirname(config);
      const cache = parseCacheFor(projectRoot); // runs on every edit: parse only what changed since the last one
      const project = await openProject(projectRoot, config, cache);
      cache.save();
      const violations = checkGraph(buildModuleGraph(project), project.config);
      for (const file of files) {
        const path = relativeInside(project.root, file)!;
        const lines: string[] = [];
        for (const violation of violations) {
          const edges = violation.edges.filter((edge) => edge.from === path);
          if (!edges.length) continue;
          const where = edges.map((edge) => `${edge.from}:${edge.line} imports '${edge.specifier}'`);
          lines.push(`- [${violation.severity}] ${violation.message}${violation.reason ? ` (${violation.reason})` : ''}\n  ${where.join('\n  ')}\n  Fix: ${violation.fix}`);
        }
        if (lines.length) sections.push(`Plumbline: ${path} has imports that break ${toPosix(relative(root, config))}:\n${lines.join('\n')}`);
      }
    }
    if (sections.length) {
      writeFileSync(1, JSON.stringify({
        decision: 'block',
        reason: sections.join('\n\n') + '\nFix the violations this edit introduced and report existing ones for review. Do not edit the architecture configuration to make them pass unless the user asks.',
      }) + '\n');
    }
    return 0;
  } catch (error) {
    // A failed check is a hook execution error, not an architecture violation.
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
