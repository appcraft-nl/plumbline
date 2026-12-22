import { expect, it, vi } from 'vitest';
import type { Project } from '../src/project.js';
import { watchProject } from '../src/watch.js';

const events = vi.hoisted(() => ({ onPath: (_path: string) => {} }));
vi.mock('../src/watch-tree.js', () => ({
  watchTree: (_root: string, options: { onPath(path: string): void }) => {
    events.onPath = options.onPath;
    return { close() {} };
  },
}));

it('rejects a query while config is invalid and retries every pending path on recovery', async () => {
  let invalid = true;
  const update = vi.fn(async (_batch: string[]) => {
    if (invalid) throw new Error('invalid YAML');
    return { parsed: ['source.ts'], removed: [], configChanged: true, resolved: 1, ms: 1 };
  });
  const watcher = watchProject({ root: '.', update } as unknown as Project, { onUpdate() {}, onError() {} });
  try {
    events.onPath('architecture.yml');
    events.onPath('source.ts');
    await expect(watcher.flush()).rejects.toThrow('invalid YAML');
    invalid = false;
    events.onPath('architecture.yml');
    await watcher.flush();
    expect(update).toHaveBeenLastCalledWith(['architecture.yml', 'source.ts']);
  } finally {
    watcher.close();
  }
});

it('keeps processing batches even if the error callback throws', async () => {
  let invalid = true;
  const update = vi.fn(async (_batch: string[]) => {
    if (invalid) throw new Error('invalid YAML');
    return { parsed: [], removed: [], configChanged: true, resolved: 0, ms: 1 };
  });
  const watcher = watchProject({ root: '.', update } as unknown as Project, {
    onUpdate() {},
    onError() { throw new Error('error callback failed'); },
  });
  try {
    events.onPath('architecture.yml');
    await expect(watcher.flush()).rejects.toThrow('invalid YAML');
    invalid = false;
    events.onPath('architecture.yml');
    await watcher.flush();
    expect(update).toHaveBeenCalledTimes(2);
  } finally {
    watcher.close();
  }
});
