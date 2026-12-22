import {
  buildModuleGraph, defaultConfig, findCycles, FORMAT_VERSION, moduleOf, orderModules, ROOT_MODULE, SCHEMA_URL, type Project,
} from '@plumbline/core';

/** What a starter file says each path is responsible for: valid, and easy to find, until someone writes it. */
const TODO_RESPONSIBILITY = 'TODO: describe what belongs here';

/** The folders that split the code into at least three groups at the smallest depth (1-4). */
export function startingFolders(project: Project): string[] {
  const files = [...project.files.keys()];
  let groups: string[] = [];
  for (let depth = 1; depth <= 4; depth++) {
    groups = [...new Set(files.map((f) => moduleOf(f, defaultConfig(), depth)))].filter((m) => m !== ROOT_MODULE);
    if (groups.length >= 3) break;
  }
  return groups.sort();
}

/** A starter architecture file: the current modules, layered in their current dependency order. */
export function starterConfig(project: Project): string {
  const graph = buildModuleGraph(project);
  const cycles = findCycles(graph);
  const cyclic = new Set(cycles.flat());
  const paths = orderModules(graph, project.config).filter((path) => !cyclic.has(path) && path !== ROOT_MODULE);
  const lines = [
    `# yaml-language-server: $schema=${SCHEMA_URL}`,
    '# Plumbline architecture file: the intended structure of this codebase.',
    '# Developers (VS Code, CLI), CI (`plumbline check`) and coding agents (MCP) all check against it.',
    '',
    `version: ${FORMAT_VERSION}`,
    '',
    '# Additional paths and globs to skip. Build output, dot folders and common test files are skipped by default.',
    'exclude: []',
    '',
    '# Top to bottom: code may only depend on code in layers below it. Each layer has a path (a folder or a file,',
    '# covering everything below it) and its responsibility: what belongs there. A layer of "siblings" lists such',
    '# paths instead, each with its own responsibility, which must not depend on each other.',
    '# This draft follows the current dependency order; edit it to what you intend.',
    paths.length ? 'layers:' : 'layers: []',
    ...paths.flatMap((path) => [`  - path: ${JSON.stringify(path)}`, `    responsibility: ${JSON.stringify(TODO_RESPONSIBILITY)}`]),
    ...cycles.map((c) => `# Dependency cycle to review: ${c.join(', ')}`),
    '',
  ];
  return lines.join('\n');
}
