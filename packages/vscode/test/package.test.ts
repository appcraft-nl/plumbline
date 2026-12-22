import { resolve } from 'node:path';
import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('node:child_process', () => ({ execFileSync: mocks.run }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    readdirSync: () => [],
    readFileSync: (path: string) => path.includes('/build/stage')
      ? JSON.stringify({ version: '0.1.0' }) : fs.readFileSync(path, 'utf8'),
    rmSync: vi.fn(),
    writeFileSync: vi.fn(),
  };
});

it('passes an absolute caller-relative output path to VSCE', async () => {
  const argv = process.argv;
  process.argv = [argv[0]!, 'package.mjs', 'custom.vsix'];
  try {
    // The packaging script is plain JavaScript with no TypeScript declaration.
    // @ts-expect-error no declaration file
    await import('../scripts/package.mjs');
    const args = mocks.run.mock.calls[1]![1] as string[];
    expect(args[args.indexOf('--out') + 1]).toBe(resolve('custom.vsix'));
  } finally {
    process.argv = argv;
  }
});
