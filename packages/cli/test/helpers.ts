// Scaffolding shared by the CLI tests.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { vi } from 'vitest';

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
