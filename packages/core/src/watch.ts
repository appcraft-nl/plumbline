import type { Project, UpdateResult } from './project.js';
import { watchTree } from './watch-tree.js';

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
  let failure: { error: unknown } | undefined;

  const reportError = (error: unknown) => {
    try {
      options.onError?.(error);
    } catch {
      // A reporting callback must not break the update queue or obscure the project error.
    }
  };

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    running = running.then(async () => {
      const batch = [...pending];
      pending.clear();
      if (!batch.length) return;
      try {
        const r = await project.update(batch);
        failure = undefined;
        if (r.parsed.length || r.removed.length || r.configChanged) options.onUpdate(r);
      } catch (error) {
        for (const path of batch) pending.add(path);
        failure = { error };
        reportError(error);
      }
    });
  };

  const watcher = watchTree(project.root, {
    onPath(rel) {
      pending.add(rel);
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, debounceMs);
    },
    onError: reportError,
  });
  return {
    async flush() {
      if (timer || pending.size) flush();
      await running;
      if (failure) throw failure.error;
    },
    close() {
      if (timer) clearTimeout(timer);
      watcher.close();
    },
  };
}
