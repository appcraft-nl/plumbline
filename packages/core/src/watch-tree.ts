// Change notifications for a project tree, as project-relative POSIX paths. macOS and Windows watch the root
// recursively at no cost. On Linux a recursive watch puts an inotify watch on every folder below the root, so
// node_modules, .git and build output alone can exhaust the limit: there each folder the project can contain gets
// its own watcher instead.
import { existsSync, readdirSync, statSync, watch as fsWatch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import { isSkippedDir } from './config.js';

export interface TreeWatcher {
  /** The folders watched one by one ('' is the root); empty for a recursive watch. */
  folders(): string[];
  close(): void;
}

export interface TreeWatchOptions {
  /** One recursive watch (default: everywhere but Linux) or one watcher per folder. */
  recursive?: boolean;
  onPath(path: string): void;
  onError(error: unknown): void;
}

const isSkipped = (rel: string) => rel.split('/').some(isSkippedDir);

export function watchTree(root: string, options: TreeWatchOptions): TreeWatcher {
  const { recursive = process.platform !== 'linux', onPath, onError } = options;
  if (recursive) {
    const watcher = fsWatch(root, { recursive: true }, (_event, filename) => {
      if (!filename) return;
      const rel = filename.toString().split(/[\\/]/).join('/');
      if (!isSkipped(rel)) onPath(rel);
    });
    watcher.on('error', onError);
    return { folders: () => [], close: () => watcher.close() };
  }

  const watchers = new Map<string, FSWatcher>();
  const unwatch = (rel: string) => {
    for (const [folder, watcher] of watchers) {
      if (folder === rel || folder.startsWith(`${rel}/`)) {
        watcher.close();
        watchers.delete(folder);
      }
    }
  };
  /** Watches `rel` and the folders below it; with `report`, also reports the files already there (a folder moved or
   * copied in arrives as one event for the folder). */
  const add = (rel: string, report: boolean) => {
    if (watchers.has(rel)) return;
    let watcher: FSWatcher;
    try {
      watcher = fsWatch(join(root, rel), (_event, name) => {
        if (name) changed(rel ? `${rel}/${name}` : name.toString());
      });
    } catch {
      return; // Gone already, or unreadable.
    }
    watcher.on('error', (e) => (existsSync(join(root, rel)) ? onError(e) : unwatch(rel)));
    watchers.set(rel, watcher);
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const child = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!isSkippedDir(e.name)) add(child, report);
      } else if (report) onPath(child);
    }
  };
  const changed = (rel: string) => {
    if (isSkipped(rel)) return;
    onPath(rel);
    let isDir = false;
    try {
      isDir = statSync(join(root, rel)).isDirectory();
    } catch {}
    if (isDir) add(rel, true);
    else unwatch(rel);
  };

  add('', false);
  return {
    folders: () => [...watchers.keys()],
    close() {
      for (const watcher of watchers.values()) watcher.close();
      watchers.clear();
    },
  };
}
