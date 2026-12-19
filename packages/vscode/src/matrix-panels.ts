// The dependency matrix of a root in a webview panel, one panel per root. The page is viz's (host 'vscode'); it asks
// for the latest matrix when it loads, and gets each update after. Its open buttons open files in the editor, and the
// active editor's file is revealed in the matrix. Panels come back after a reload or restart through the serializer:
// the page's webview state names its root.
import { randomBytes } from 'node:crypto';
import { basename, join } from 'node:path';
import * as vscode from 'vscode';
import { relativeInside } from '@plumbline/core';
import { renderHtml } from '@plumbline/viz';
import type { LiveProject } from './live-project.js';
import { parsePageMessage } from './page-messages.js';
import { UsesFeed } from './uses.js';
import type { WorkspaceRoots } from './workspace-roots.js';

export const VIEW_TYPE = 'plumbline.matrix';

/** What a panel's page has reported, for the VSIX test. */
export interface PanelReport { root: string; ready: boolean; errors: string[] }

interface Panel { panel: vscode.WebviewPanel; project: LiveProject; report: PanelReport }

export class MatrixPanels implements vscode.Disposable {
  private readonly panels = new Map<string, Panel>();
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
        for (const [root, { panel }] of this.panels) if (!open.has(root)) panel.dispose();
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        for (const p of this.panels.values()) if (p.panel.visible) this.selectEditorFile(p, editor);
      }),
    );
  }

  /** What each open panel's page has reported. */
  list(): PanelReport[] { return [...this.panels.values()].map(({ report }) => ({ ...report, errors: [...report.errors] })); }

  /** Shows the matrix of `project`, in its panel if it has one. */
  show(project: LiveProject): void {
    const existing = this.panels.get(project.root);
    if (existing) return existing.panel.reveal();
    // Beside the editor, if one is open, so the file that the matrix opens or follows stays in view.
    const column = vscode.window.activeTextEditor ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active;
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, title(project), column);
    this.attach(panel, project);
  }

  private attach(panel: vscode.WebviewPanel, project: LiveProject): void {
    const p: Panel = { panel, project, report: { root: project.root, ready: false, errors: [] } };
    this.panels.set(project.root, p);
    panel.title = title(project);
    // No local resources: the page inlines everything it needs.
    panel.webview.options = { enableScripts: true, localResourceRoots: [] };
    panel.webview.html = renderHtml(project.dsm, { host: 'vscode', nonce: randomBytes(16).toString('base64'), title: title(project) });
    // A hidden panel drops what it is sent and reloads its page when shown again, which then asks for the matrix.
    const post = () => void panel.webview.postMessage({ event: 'dsm', data: project.dsm });
    // Uses are counted on request, for the cells the page shows (uses.ts); the page asks again after each update.
    const uses = new UsesFeed(project, (results) => void panel.webview.postMessage({ event: 'uses', data: results }));
    const stop = project.onUpdate(() => {
      uses.reset();
      if (panel.visible) post();
    });
    const received = panel.webview.onDidReceiveMessage((raw: unknown) => {
      const message = parsePageMessage(raw, project.project.files);
      if (message?.type === 'ready') {
        p.report.ready = true;
        post();
        this.selectEditorFile(p, vscode.window.activeTextEditor);
      } else if (message?.type === 'error') {
        p.report.errors.push(message.message);
        this.log.error(`Matrix page of ${project.root}: ${message.message}`);
      } else if (message?.type === 'open') {
        void this.open(panel, join(project.root, message.path), message.line);
      } else if (message?.type === 'uses') {
        if (message.fresh) uses.reset();
        void uses.request(message.cells);
      }
    });
    panel.onDidDispose(() => {
      stop();
      uses.reset();
      received.dispose();
      if (this.panels.get(project.root) === p) this.panels.delete(project.root);
    });
  }

  /** Reveals the editor's file in the panel, if it belongs to its project. */
  private selectEditorFile({ panel, project }: Panel, editor: vscode.TextEditor | undefined): void {
    if (editor?.document.uri.scheme !== 'file') return;
    const path = relativeInside(project.root, editor.document.uri.fsPath);
    if (path && project.project.files.has(path)) void panel.webview.postMessage({ event: 'select', data: path });
  }

  /** Opens `file` at `line` in another editor group than the panel's, so the matrix stays in view. */
  private async open(panel: vscode.WebviewPanel, file: string, line: number | undefined): Promise<void> {
    try {
      const at = line === undefined ? undefined : new vscode.Position(line - 1, 0);
      await vscode.window.showTextDocument(vscode.Uri.file(file), {
        viewColumn: panel.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One,
        selection: at && new vscode.Range(at, at),
      });
    } catch (e) {
      void vscode.window.showErrorMessage(`Plumbline could not open ${file}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  dispose(): void {
    for (const { panel } of this.panels.values()) panel.dispose();
    for (const d of this.disposables) d.dispose();
  }
}

const title = (project: LiveProject) => `Plumbline: ${basename(project.root)}`;
