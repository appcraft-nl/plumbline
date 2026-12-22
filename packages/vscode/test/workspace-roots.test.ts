import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const change = vi.fn();
  const disposable = { dispose() {} };
  return {
    change,
    open: vi.fn(),
    watcher: {
      onDidChange: change,
      onDidCreate: () => disposable,
      onDidDelete: () => disposable,
      ...disposable,
    },
  };
});

vi.mock('vscode', () => ({
  EventEmitter: class { event = vi.fn(); fire = vi.fn(); dispose() {} },
  workspace: {
    workspaceFolders: [{ uri: { scheme: 'file', fsPath: '/repo' } }],
    findFiles: async () => [{ fsPath: '/repo/architecture.yml' }],
    createFileSystemWatcher: () => mocks.watcher,
    onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
  },
}));
vi.mock('../src/live-project.js', () => ({ LiveProject: { open: mocks.open } }));

import { WorkspaceRoots } from '../src/workspace-roots.js';

describe('WorkspaceRoots', () => {
  it('retries a failed project opening when its configuration changes', async () => {
    const project = { root: '/repo', dsm: { stats: { files: 1, errors: 0, warnings: 0 } }, dispose: vi.fn() };
    mocks.open.mockRejectedValueOnce(new Error('Invalid configuration')).mockResolvedValueOnce(project);
    mocks.change.mockReturnValue({ dispose() {} });
    const roots = new WorkspaceRoots({ error: vi.fn(), info: vi.fn() } as never);
    try {
      await roots.refresh();
      expect(await roots.list()).toEqual([]);
      expect(mocks.change).toHaveBeenCalledOnce();
      await mocks.change.mock.calls[0]![0]();
      expect(await roots.list()).toEqual([project]);
    } finally {
      roots.dispose();
    }
  });
});
