// The Plumbline extension: keeps a live project per root and offers the dependency matrix.
import * as vscode from 'vscode';
import { basename } from 'node:path';
import type { LiveProject } from './live-project.js';
import { WorkspaceRoots } from './workspace-roots.js';

/** What activate() returns, for other extensions and the VSIX test. */
export interface PlumblineApi {
  /** The open projects, once scanned: root and stats. */
  roots(): Promise<{ root: string; files: number; errors: number; warnings: number }[]>;
}

export function activate(context: vscode.ExtensionContext): PlumblineApi {
  const log = vscode.window.createOutputChannel('Plumbline', { log: true });
  const roots = new WorkspaceRoots(log);
  context.subscriptions.push(log, roots);
  void roots.refresh();

  context.subscriptions.push(
    vscode.commands.registerCommand('plumbline.showMatrix', async () => {
      const project = await pickProject(roots);
      if (!project) return;
      const s = project.dsm.stats;
      void vscode.window.showInformationMessage(
        `Plumbline: ${basename(project.root)} has ${s.files} files, ${s.errors} errors and ${s.warnings} warnings.`,
      );
    }),
  );

  return {
    async roots() {
      return (await roots.list()).map((p) => ({ root: p.root, ...pick(p.dsm.stats) }));
    },
  };
}

export function deactivate(): void {}

const pick = ({ files, errors, warnings }: { files: number; errors: number; warnings: number }) => ({ files, errors, warnings });

/** The only project, or the one the user picks. */
async function pickProject(roots: WorkspaceRoots): Promise<LiveProject | undefined> {
  const projects = await roots.list();
  if (projects.length <= 1) {
    if (!projects.length) void vscode.window.showWarningMessage('Plumbline: no architecture.yml found in this workspace.');
    return projects[0];
  }
  const items = projects.map((p) => ({ label: basename(p.root), description: vscode.workspace.asRelativePath(p.root), project: p }));
  return (await vscode.window.showQuickPick(items, { placeHolder: 'Show the dependency matrix of' }))?.project;
}
