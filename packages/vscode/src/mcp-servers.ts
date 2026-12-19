// Registers the Plumbline MCP server with VS Code: one per root, so agents in VS Code get it without an .mcp.json. It
// is the CLI's `plumbline mcp -C <root>` on stdio, run by VS Code's own Node (ELECTRON_RUN_AS_NODE), so nothing needs
// to be on PATH. It keeps its own project, separate from the extension's.
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as vscode from 'vscode';
import type { WorkspaceRoots } from './workspace-roots.js';

export const PROVIDER_ID = 'plumbline.mcp';

// The CLI's bin.js sits next to its entry point (dist/index.js), which is what the package exports.
const BIN = fileURLToPath(new URL('./bin.js', import.meta.resolve('plumbline')));

export class McpServers implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [this.changed];

  constructor(private readonly roots: WorkspaceRoots, private readonly version: string) {
    this.disposables.push(
      vscode.lm.registerMcpServerDefinitionProvider(PROVIDER_ID, {
        onDidChangeMcpServerDefinitions: this.changed.event,
        provideMcpServerDefinitions: () => this.definitions(),
      }),
      roots.onDidChange(() => this.changed.fire()),
    );
  }

  /** A server per root, as VS Code starts it. */
  async definitions(): Promise<vscode.McpStdioServerDefinition[]> {
    return (await this.roots.list()).map((project) => {
      const server = new vscode.McpStdioServerDefinition(
        `Plumbline: ${basename(project.root)}`,
        process.execPath,
        [BIN, 'mcp', '-C', project.root],
        { ELECTRON_RUN_AS_NODE: 1 },
        this.version,
      );
      server.cwd = vscode.Uri.file(project.root);
      return server;
    });
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
