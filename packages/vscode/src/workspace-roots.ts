// The live projects of the open workspace: one per root (see roots.ts), added and dropped as workspace folders and
// architecture files come and go.
import * as vscode from 'vscode';
import { LiveProject } from './live-project.js';
import { CONFIG_GLOB, pickRoots } from './roots.js';

export class WorkspaceRoots implements vscode.Disposable {
  private readonly projects = new Map<string, Promise<LiveProject | undefined>>();
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [this.changed];
  private refreshing: Promise<void> = Promise.resolve();

  /** Fires after roots were added or removed. */
  readonly onDidChange = this.changed.event;

  constructor(private readonly log: vscode.LogOutputChannel) {
    const watcher = vscode.workspace.createFileSystemWatcher(CONFIG_GLOB, false, false, false);
    this.disposables.push(
      watcher,
      watcher.onDidCreate(() => this.refresh()),
      watcher.onDidChange(() => this.refresh()),
      watcher.onDidDelete(() => this.refresh()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.refresh()),
    );
  }

  /** Finds the roots again, opening new projects and closing those that are gone. Resolves once all are scanned. */
  refresh(): Promise<void> {
    this.refreshing = this.refreshing.then(() => this.sync()).catch((e) => this.log.error(String(e)));
    return this.refreshing;
  }

  /** The open projects, once scanned. */
  async list(): Promise<LiveProject[]> {
    await this.refreshing;
    const all = await Promise.all(this.projects.values());
    return all.filter((p): p is LiveProject => p !== undefined);
  }

  /** The project for `root`, if it is one. */
  async get(root: string): Promise<LiveProject | undefined> {
    await this.refreshing;
    return this.projects.get(root);
  }

  private async sync(): Promise<void> {
    const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
    const files = await vscode.workspace.findFiles(CONFIG_GLOB, '**/node_modules/**');
    const roots = new Set(pickRoots(folders, files.map((f) => f.fsPath)));
    let changed = false;
    for (const [root, project] of this.projects) {
      if (roots.has(root)) continue;
      this.projects.delete(root);
      void project.then((p) => p?.dispose());
      changed = true;
    }
    for (const root of roots) {
      if (this.projects.has(root)) continue;
      const project = this.open(root);
      this.projects.set(root, project);
      void project.then((opened) => {
        if (!opened && this.projects.get(root) === project) this.projects.delete(root);
      });
      changed = true;
    }
    await Promise.all(this.projects.values());
    if (changed) this.changed.fire();
  }

  private async open(root: string): Promise<LiveProject | undefined> {
    const t0 = performance.now();
    try {
      const project = await LiveProject.open(root, (e) => this.log.error(`${root}: ${String(e)}`));
      const s = project.dsm.stats;
      this.log.info(`${root}: ${s.files} files, ${s.errors} errors, ${s.warnings} warnings (${(performance.now() - t0).toFixed(0)} ms)`);
      return project;
    } catch (e) {
      this.log.error(`${root}: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    }
  }

  dispose(): void {
    for (const project of this.projects.values()) void project.then((p) => p?.dispose());
    this.projects.clear();
    for (const d of this.disposables) d.dispose();
  }
}
