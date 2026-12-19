// One project root kept current while files change, as `plumbline watch` does. No `vscode` import.
import { buildDsm, findLookalikes, watchProject, type Dsm, type Lookalike, type Project, type ProjectWatcher, type UpdateResult } from '@plumbline/core';
import { openProject } from 'plumbline';

export class LiveProject {
  private readonly listeners = new Set<(dsm: Dsm, update: UpdateResult) => void>();
  private watcher?: ProjectWatcher;
  private current: Dsm;
  private copies: Lookalike[];

  private constructor(readonly project: Project, onError: (error: unknown) => void) {
    this.current = buildDsm(project);
    this.copies = findLookalikes(project);
    this.watcher = watchProject(project, {
      onUpdate: (update) => {
        this.current = buildDsm(project);
        this.copies = findLookalikes(project);
        for (const fn of this.listeners) fn(this.current, update);
      },
      onError,
    });
  }

  /** Scans `root` with every built-in language and starts watching it. */
  static async open(root: string, onError: (error: unknown) => void): Promise<LiveProject> {
    return new LiveProject(await openProject(root), onError);
  }

  get root(): string { return this.project.root; }

  /** The matrix as of the last update. */
  get dsm(): Dsm { return this.current; }

  /** Look-alike exports (possible copies) as of the last update. */
  get lookalikes(): Lookalike[] { return this.copies; }

  /** Calls `fn` after each update; returns a function that stops it. */
  onUpdate(fn: (dsm: Dsm, update: UpdateResult) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Applies changes still waiting for the debounce. */
  flush(): Promise<void> { return this.watcher?.flush() ?? Promise.resolve(); }

  dispose(): void {
    this.watcher?.close();
    this.watcher = undefined;
    this.listeners.clear();
  }
}
