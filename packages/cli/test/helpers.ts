// Scaffolding shared by the CLI tests.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';

export const repo = join(import.meta.dirname, '../../..');
/** The built CLI: `pnpm test` builds before it runs. */
export const bin = join(repo, 'packages/cli/dist/bin.js');
export const example = (name: string) => join(repo, 'examples', name);
export const tempDir = (prefix: string) => mkdtempSync(join(tmpdir(), `plumbline-${prefix}-`));
export const eventually = (assertion: () => void, timeout = 5000) => vi.waitFor(assertion, { timeout, interval: 25 });
