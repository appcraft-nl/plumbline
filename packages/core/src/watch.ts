import { watch as fsWatch } from 'node:fs';
import { DEFAULT_EXCLUDE_DIRS } from './config.js';
import type { Project, UpdateResult } from './project.js';

export interface ProjectWatcher {
  /** Applies pending changes now instead of waiting for the debounce. Call before answering a query. */
  flush(): Promise<void>;
  close(): void;
}

export interface WatchOptions {
  /** Quiet period before a batch of changes is processed. Default 150 ms. */
  debounceMs?: number;
  onUpdate(result: UpdateResult): void;
  onError?(error: unknown): void;
}

/**
 * Watches the project root and applies changes incrementally, batching bursts of events
 * (git checkout, formatters, package installs).
 */
export function watchProject(project: Project, options: WatchOptions): ProjectWatcher {
  const debounceMs = options.debounceMs ?? 150;
  const pending = new Set<string>();
  let timer: NodeJS.Timeout | undefined;
  let running = Promise.resolve();

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    const batch = [...pending];
    pending.clear();
    running = running
      .then(() => project.update(batch))
      .then((r) => {
        if (r.parsed.length || r.removed.length || r.configChanged) options.onUpdate(r);
      })
      .catch((e) => options.onError?.(e));
  };

  const watcher = fsWatch(project.root, { recursive: true }, (_event, filename) => {
    if (!filename) return;
    const rel = filename.toString().split(/[\\/]/);
    if (rel.some((d) => DEFAULT_EXCLUDE_DIRS.has(d) || (d.startsWith('.') && d.length > 1))) return;
    pending.add(rel.join('/'));
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, debounceMs);
  });
  watcher.on('error', (e) => options.onError?.(e));
  return {
    flush() {
      if (timer) flush();
      return running;
    },
    close() {
      if (timer) clearTimeout(timer);
      watcher.close();
    },
  };
}
