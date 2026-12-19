import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { buildModuleGraph, checkGraph, findConfigFile, findLookalikes, markOrigin, originAdvice, relativeInside, toPosix, type Edge, type Origin, type Violation } from '@plumbline/core';
import { gitChanges } from './git.js';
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

const label = (v: { severity: string; origin?: string }) => (v.origin ? `${v.severity}, ${v.origin}` : v.severity);

/** One entry per violation with imports that `select` picks: what it breaks, where, how to fix it and what not to do. */
function describe(violations: Violation[], select: (edge: Edge) => boolean): string[] {
  return violations.flatMap((violation) => {
    const edges = violation.edges.filter(select);
    if (!edges.length) return [];
    const where = edges.map((edge) => `${edge.from}:${edge.line} imports '${edge.specifier}'${edge.via ? ` -> ${[...edge.via, edge.to].join(' -> ')}` : ''}`);
    const avoid = violation.avoid.length ? `\n  Not a fix: ${violation.avoid.join('; ')}.` : '';
    return [`- [${label(violation)}] ${violation.message}${violation.reason ? ` (${violation.reason})` : ''}\n  ${where.join('\n  ')}\n  Fix: ${violation.fix}${avoid}`];
  });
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
    const reported: { origin?: Origin }[] = [];
    for (const [config, files] of groups) {
      const projectRoot = configOption ? root : dirname(config);
      const cache = parseCacheFor(projectRoot); // runs on every edit: parse only what changed since the last one
      const project = await openProject(projectRoot, config, cache);
      cache.save();
      const changes = gitChanges(projectRoot);
      const violations = checkGraph(buildModuleGraph(project), project.config).map((v) => markOrigin(v, changes));
      const lookalikes = findLookalikes(project).map((l) => markOrigin(l, changes, [l.file]));
      const configName = toPosix(relative(root, config));
      for (const file of files) {
        const path = relativeInside(project.root, file)!;
        // Its own imports, and imports of other files that it passes on by re-exporting what they import.
        const ownEdge = (edge: Edge) => edge.from === path;
        const passedEdge = (edge: Edge) => edge.from !== path && !!edge.via?.includes(path);
        const own = describe(violations, ownEdge);
        const passed = describe(violations, passedEdge);
        reported.push(...violations.filter((v) => v.edges.some((e) => ownEdge(e) || passedEdge(e))));
        if (own.length) sections.push(`Plumbline: ${path} has imports that break ${configName}:\n${own.join('\n')}`);
        if (passed.length) sections.push(`Plumbline: ${path} passes on imports that break ${configName}:\n${passed.join('\n')}`);
        const copied = lookalikes.filter((l) => l.file === path || l.edges.some((edge) => edge.from === path));
        reported.push(...copied);
        const copies = copied.map((l) => {
          const where = l.edges.map((edge) => `${edge.from}:${edge.line} imports '${edge.specifier}'`);
          return `- [${label(l)}] ${l.message}\n  ${where.join('\n  ')}\n  Fix: ${l.fix}`;
        });
        if (copies.length) sections.push(`Plumbline: ${path} may copy what ${configName} keeps out of reach:\n${copies.join('\n')}`);
      }
    }
    if (sections.length) {
      const advice = originAdvice(reported)?.replace('the imports in introducedImports', 'the imports the change added');
      writeFileSync(1, JSON.stringify({
        decision: 'block',
        reason: sections.join('\n\n') + `\n${advice || 'Fix the violations this edit introduced and report existing ones for review without fixing them.'} `
          + 'Do not edit the architecture configuration to make them pass unless the user asks.',
      }) + '\n');
    }
    return 0;
  } catch (error) {
    // A failed check is a hook execution error, not an architecture violation.
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
