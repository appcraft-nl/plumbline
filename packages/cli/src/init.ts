import { moduleOf, type Dsm, type Project } from '@plumbline/core';

/** The smallest folder depth (1-4) that splits the code into at least three modules. */
export function pickModuleDepth(project: Project): number {
  const files = [...project.files.keys()];
  for (let depth = 1; depth <= 4; depth++) {
    const config = { ...project.config, modules: {}, moduleDepth: depth };
    if (new Set(files.map((f) => moduleOf(f, config))).size >= 3) return depth;
  }
  return 2;
}

/** A starter architecture file: the current modules, layered in their current dependency order. */
export function starterConfig(dsm: Dsm, depth: number): string {
  // Modules in a cycle cannot be layered yet; leaving them out keeps the draft passing.
  const cyclic = new Set(dsm.cycles.flat());
  const mods = dsm.modules.map((m) => m.name).filter((m) => !cyclic.has(m));
  const lines = [
    '# Plumbline architecture file: the intended structure of this codebase.',
    '# Developers (VS Code, CLI), CI (`plumbline check`) and coding agents (MCP) all check against it.',
    '',
    '# Folders to analyse, and files to skip.',
    'include: ["."]',
    'exclude: ["**/*.test.*", "**/*.spec.*", "**/test/**", "**/tests/**"]',
    '',
    '# Files are grouped into modules by their first N folders. Name modules explicitly to override:',
    '# modules:',
    '#   domain: src/domain',
    '#   infra: [src/db, src/http]',
    `moduleDepth: ${depth}`,
    '',
    '# Top to bottom. A module may only depend on modules in layers below it.',
    '# A nested list is one layer of siblings that must not depend on each other.',
    '# This draft follows the current dependency order; edit it to what you intend.',
    mods.length ? 'layers:' : 'layers: []',
    ...mods.map((m) => `  - ${JSON.stringify(m)}`),
    ...dsm.cycles.map((c) => `# Not layered yet, they depend on each other: ${c.join(', ')}`),
    '',
    '# Extra rules. `deny` forbids targets; `allow` permits only the listed targets.',
    'rules: []',
    '#  - name: domain stays pure',
    '#    from: domain',
    '#    deny: [infra, ui]',
    '#    reason: Domain logic must be testable without I/O.',
    '',
    '# Dependency cycles between modules: error, warn or off.',
    'cycles: warn',
    '',
  ];
  return lines.join('\n');
}
