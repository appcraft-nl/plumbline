// Violations in the Problems panel: one diagnostic per import behind each violation (problems.ts), refreshed after
// every update of its project. Related information points at the imported file.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { Dsm } from '@plumbline/core';
import type { LiveProject } from './live-project.js';
import { importProblems, lookalikeProblems, specifierColumns } from './problems.js';
import type { WorkspaceRoots } from './workspace-roots.js';

export class Diagnostics implements vscode.Disposable {
  private readonly collection = vscode.languages.createDiagnosticCollection('plumbline');
  /** Per root: the files it has diagnostics on, and what stops following its updates. */
  private readonly published = new Map<string, { uris: vscode.Uri[]; stop: () => void }>();
  private readonly subscription: vscode.Disposable;

  constructor(private readonly roots: WorkspaceRoots) {
    this.subscription = roots.onDidChange(() => void this.sync());
    void this.sync();
  }

  /** Follows new roots and clears the diagnostics of roots that are gone. */
  private async sync(): Promise<void> {
    const projects = await this.roots.list();
    const open = new Set(projects.map((p) => p.root));
    for (const [root, entry] of this.published) {
      if (open.has(root)) continue;
      entry.stop();
      for (const uri of entry.uris) this.collection.delete(uri);
      this.published.delete(root);
    }
    for (const project of projects) {
      if (this.published.has(project.root)) continue;
      const entry = { uris: [] as vscode.Uri[], stop: project.onUpdate((dsm) => this.publish(project, dsm)) };
      this.published.set(project.root, entry);
      this.publish(project, project.dsm);
    }
  }

  private publish(project: LiveProject, dsm: Dsm): void {
    const entry = this.published.get(project.root);
    if (!entry) return;
    const byFile = new Map<string, vscode.Diagnostic[]>();
    const lines = lineReader();
    for (const p of [...importProblems(dsm.violations), ...lookalikeProblems(project.lookalikes)]) {
      const file = join(project.root, p.file);
      const text = lines(file, p.line);
      const [start, end] = specifierColumns(text, p.specifier);
      const range = new vscode.Range(p.line - 1, start, p.line - 1, end);
      const severity = p.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
      const d = new vscode.Diagnostic(range, p.message, severity);
      d.source = 'Plumbline';
      d.code = p.kind;
      d.relatedInformation = [
        new vscode.DiagnosticRelatedInformation(new vscode.Location(vscode.Uri.file(join(project.root, p.target)), new vscode.Position(0, 0)), `imports ${p.target}`),
      ];
      if (p.original) {
        const at = new vscode.Location(vscode.Uri.file(join(project.root, p.original)), new vscode.Position(0, 0));
        d.relatedInformation.push(new vscode.DiagnosticRelatedInformation(at, `looks like ${p.original}`));
      }
      let list = byFile.get(file);
      if (!list) byFile.set(file, (list = []));
      list.push(d);
    }
    for (const uri of entry.uris) if (!byFile.has(uri.fsPath)) this.collection.delete(uri);
    entry.uris = [...byFile.keys()].map((f) => vscode.Uri.file(f));
    for (const uri of entry.uris) this.collection.set(uri, byFile.get(uri.fsPath));
  }

  dispose(): void {
    this.subscription.dispose();
    for (const entry of this.published.values()) entry.stop();
    this.collection.dispose();
  }
}

/** Reads a 1-based line of a file from disk, which is what the project scanned (an editor may hold unsaved edits). */
function lineReader(): (file: string, line: number) => string {
  const cache = new Map<string, string[]>();
  return (file, line) => {
    let lines = cache.get(file);
    if (!lines) {
      try {
        lines = readFileSync(file, 'utf8').split(/\r?\n/);
      } catch {
        lines = [];
      }
      cache.set(file, lines);
    }
    return lines[line - 1] ?? '';
  };
}
