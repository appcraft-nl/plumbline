import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { watchTree, type TreeWatcher } from '../src/watch-tree.js';

// The folder-by-folder mode Linux uses; macOS and Windows watch recursively, but it runs on any platform.
describe('watchTree, one watcher per folder', () => {
  let root: string;
  let tree: TreeWatcher | undefined;
  afterEach(() => {
    tree?.close();
    rmSync(root, { recursive: true, force: true });
  });

  async function start() {
    root = mkdtempSync(join(tmpdir(), 'plumbline-tree-watch-'));
    mkdirSync(join(root, 'src/ui'), { recursive: true });
    mkdirSync(join(root, 'node_modules/pkg'), { recursive: true });
    const seen = new Set<string>();
    tree = watchTree(root, { recursive: false, onPath: (p: string) => seen.add(p), onError: (e: unknown) => { throw e; } });
    await new Promise((resolve) => setTimeout(resolve, 100)); // macOS arms its watchers asynchronously
    return seen;
  }
  const eventually = (assertion: () => void) => vi.waitFor(assertion, { timeout: 5000, interval: 25 });

  it('watches source folders but not skipped ones', async () => {
    await start();
    expect(tree!.folders().sort()).toEqual(['', 'src', 'src/ui']);
  });

  it('reports changes in nested folders and ignores skipped ones', async () => {
    const seen = await start();
    writeFileSync(join(root, 'node_modules/pkg/index.ts'), '');
    writeFileSync(join(root, 'src/ui/App.ts'), '');
    await eventually(() => expect(seen).toContain('src/ui/App.ts'));
    expect([...seen].some((p) => p.startsWith('node_modules'))).toBe(false);
  });

  it('follows folders created later, including files already in them', async () => {
    const seen = await start();
    mkdirSync(join(root, 'src/domain/model'), { recursive: true });
    writeFileSync(join(root, 'src/domain/model/order.ts'), '');
    await eventually(() => expect(seen).toContain('src/domain/model/order.ts'));
    expect(tree!.folders()).toContain('src/domain/model');
  });

  it('stops watching a removed folder', async () => {
    await start();
    rmSync(join(root, 'src/ui'), { recursive: true });
    await eventually(() => expect(tree!.folders()).not.toContain('src/ui'));
  });
});
