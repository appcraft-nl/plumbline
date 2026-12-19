// The Plumbline extension: keeps a live project per root and offers the dependency matrix.
import * as vscode from 'vscode';
import { basename } from 'node:path';
import { Diagnostics } from './diagnostics.js';
import type { LiveProject } from './live-project.js';
import { MatrixPanels, type PanelReport } from './matrix-panels.js';
import { McpServers } from './mcp-servers.js';
import { WorkspaceRoots } from './workspace-roots.js';

/** What activate() returns, for other extensions and the VSIX test. */
export interface PlumblineApi {
  /** The open projects, once scanned: root and stats. */
  roots(): Promise<{ root: string; files: number; errors: number; warnings: number }[]>;
  /** The open matrix panels: whether their page has loaded, and the script errors it reported. */
  panels(): PanelReport[];
  /** The MCP servers the extension provides to VS Code, one per root. */
  mcpServers(): Promise<{ label: string; command: string; args: string[]; env: Record<string, string | number | null> }[]>;
}

export function activate(context: vscode.ExtensionContext): PlumblineApi {
  const log = vscode.window.createOutputChannel('Plumbline', { log: true });
  const roots = new WorkspaceRoots(log);
  const panels = new MatrixPanels(roots, log);
  const mcp = new McpServers(roots, context.extension.packageJSON.version);
  context.subscriptions.push(log, roots, panels, new Diagnostics(roots), mcp);
  void roots.refresh();

  context.subscriptions.push(
    vscode.commands.registerCommand('plumbline.showMatrix', async () => {
      const project = await pickProject(roots);
      if (project) panels.show(project);
    }),
  );

  return {
    async roots() {
      return (await roots.list()).map((p) => ({ root: p.root, ...pick(p.dsm.stats) }));
    },
    panels: () => panels.list(),
    async mcpServers() {
      return (await mcp.definitions()).map(({ label, command, args, env }) => ({ label, command, args, env }));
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
