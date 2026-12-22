// Scaffolding shared by the CLI tests.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, vi } from 'vitest';
import { buildModuleGraph, checkGraph, checkImport, type Project } from '@plumbline/core';

export const repo = join(import.meta.dirname, '../../..');
/** The built CLI: `pnpm test` builds before it runs. */
export const bin = join(repo, 'packages/cli/dist/bin.js');
export const example = (name: string) => join(repo, 'examples', name);
export const tempDir = (prefix: string) => mkdtempSync(join(tmpdir(), `plumbline-${prefix}-`));
export const eventually = (assertion: () => void, timeout = 5000) => vi.waitFor(assertion, { timeout, interval: 25 });

export function writeProjectFiles(root: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

/** Compare a planned file import with the layer/rule evidence after writing it and rescanning. */
export async function expectImportParity(project: Project, from: string, to: string, names: string[], source: string) {
  const planned = checkImport(project, from, to, undefined, names);
  expect(planned.violations.every((v) => v.edges.length === 0)).toBe(true);
  writeProjectFiles(project.root, { [from]: source });
  await project.scan();
  const actual = checkGraph(buildModuleGraph(project), project.config)
    .filter((v) => v.kind !== 'cycle' && v.edges.some((e) => e.from === from));
  const pairs = (items: typeof actual) => items.map(({ from, to, kind, severity }) => ({ from, to, kind, severity }));
  expect(pairs(planned.violations)).toEqual(pairs(actual));
  expect(planned.allowed).toBe(!actual.some((v) => v.severity === 'error'));
  return actual;
}
