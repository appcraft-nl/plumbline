// The dependency matrix of a root in a webview panel, one panel per root. The page is viz's (host 'vscode'); it asks
// for the latest matrix when it loads, and gets each update after. Panels come back after a reload or restart through
// the serializer: the page's webview state names its root.
import { randomBytes } from 'node:crypto';
import { basename } from 'node:path';
import * as vscode from 'vscode';
import { renderHtml } from '@plumbline/viz';
import type { LiveProject } from './live-project.js';
import type { WorkspaceRoots } from './workspace-roots.js';

export const VIEW_TYPE = 'plumbline.matrix';

/** A message the page posts to the extension (page/vscode.js). */
type PageMessage = { type: 'ready' } | { type: 'error'; message: string };

/** What a panel's page has reported, for the VSIX test. */
export interface PanelReport { root: string; ready: boolean; errors: string[] }

export class MatrixPanels implements vscode.Disposable {
  private readonly panels = new Map<string, vscode.WebviewPanel>();
  private readonly reports = new Map<vscode.WebviewPanel, PanelReport>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(roots: WorkspaceRoots, private readonly log: vscode.LogOutputChannel) {
    this.disposables.push(
      vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
        deserializeWebviewPanel: async (panel, state: unknown) => {
          const root = (state as { root?: unknown } | undefined)?.root;
          const project = typeof root === 'string' ? await roots.get(root) : undefined;
          if (project && !this.panels.has(project.root)) this.attach(panel, project);
          else panel.dispose(); // its root is gone, or already has a panel
        },
      }),
      // A root that is no longer one (its architecture file was deleted) takes its panel along.
      roots.onDidChange(async () => {
        const open = new Set((await roots.list()).map((p) => p.root));
        for (const [root, panel] of this.panels) if (!open.has(root)) panel.dispose();
      }),
    );
  }

  /** What each open panel's page has reported. */
  list(): PanelReport[] { return [...this.reports.values()].map((r) => ({ ...r, errors: [...r.errors] })); }

  /** Shows the matrix of `project`, in its panel if it has one. */
  show(project: LiveProject): void {
    const existing = this.panels.get(project.root);
    if (existing) return existing.reveal();
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, title(project), vscode.ViewColumn.Active);
    this.attach(panel, project);
  }

  private attach(panel: vscode.WebviewPanel, project: LiveProject): void {
    this.panels.set(project.root, panel);
    panel.title = title(project);
    // No local resources: the page inlines everything it needs.
    panel.webview.options = { enableScripts: true, localResourceRoots: [] };
    panel.webview.html = renderHtml(project.dsm, { host: 'vscode', nonce: randomBytes(16).toString('base64'), title: title(project) });
    // A hidden panel drops what it is sent and reloads its page when shown again, which then asks for the matrix.
    const post = () => void panel.webview.postMessage({ event: 'dsm', data: project.dsm });
    const stop = project.onUpdate(() => { if (panel.visible) post(); });
    const report: PanelReport = { root: project.root, ready: false, errors: [] };
    this.reports.set(panel, report);
    const received = panel.webview.onDidReceiveMessage((message: PageMessage) => {
      if (message?.type === 'ready') {
        report.ready = true;
        post();
      } else if (message?.type === 'error') {
        report.errors.push(String(message.message));
        this.log.error(`Matrix page of ${project.root}: ${message.message}`);
      }
    });
    panel.onDidDispose(() => {
      stop();
      received.dispose();
      this.reports.delete(panel);
      if (this.panels.get(project.root) === panel) this.panels.delete(project.root);
    });
  }

  dispose(): void {
    for (const panel of this.panels.values()) panel.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

const title = (project: LiveProject) => `Plumbline: ${basename(project.root)}`;
