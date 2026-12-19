// How much one file uses another, by asking the language servers VS Code has: for a target file, the symbols it
// declares (document symbols), and where each is referenced (references). A cell's weight in "uses" is then the
// references from its importing files into its imported files, not counting the import statements themselves.
// Nothing here is syntax-only: what it finds depends on the language extensions installed, and a file with no language
// server answering has no data.
import * as vscode from 'vscode';
import { join } from 'node:path';
import { relativeInside, type Project } from '@plumbline/core';
import { cellUses, type UsesOf } from './cell-uses.js';
import type { LiveProject } from './live-project.js';

// Containers whose members are used by name (a call to a method does not name its class): their children are queried
// too, one level down.
const CONTAINERS = new Set([
  vscode.SymbolKind.Class, vscode.SymbolKind.Interface, vscode.SymbolKind.Namespace, vscode.SymbolKind.Module,
  vscode.SymbolKind.Enum, vscode.SymbolKind.Struct, vscode.SymbolKind.Object, vscode.SymbolKind.Package,
]);

export class UseCounter {
  private readonly cache = new Map<string, Promise<UsesOf | undefined>>();
  /**
   * Per language: whether a language server answers for it. Kept across updates: finding out can take seconds, as
   * language extensions start only when a file of their language opens.
   */
  private readonly languages = new Map<string, Promise<boolean>>();

  constructor(private readonly project: Project) {}

  /** Forgets the counts: after any change, a reference anywhere may have come or gone. */
  clear(): void { this.cache.clear(); }

  /** The references into `target` (relative to the root), by file; undefined if no language server answered. */
  usesOf(target: string): Promise<UsesOf | undefined> {
    let uses = this.cache.get(target);
    if (!uses) this.cache.set(target, (uses = this.count(target)));
    return uses;
  }

  private async count(target: string): Promise<UsesOf | undefined> {
    const root = this.project.root;
    const uri = vscode.Uri.file(join(root, target));
    // Opening the document (not in an editor) starts its language's extension, if one is installed and not running.
    const doc = await Promise.resolve(vscode.workspace.openTextDocument(uri)).catch(() => undefined);
    if (!doc) return undefined;
    let symbols = await documentSymbols(uri);
    if (!symbols.length) {
      if (!(await this.answers(doc.languageId, uri))) return undefined;
      symbols = await documentSymbols(uri);
    }
    const positions = symbols.flatMap((s) => symbolPositions(s));
    // A reference on an import's line (its specifier's) is the import naming what it imports. In an import over several
    // lines, names on the other lines still count.
    const importLines = new Set(this.project.edges().filter((e) => e.to === target).map((e) => `${e.from}:${e.line}`));
    const seen = new Set<string>();
    const uses = new Map<string, number>();
    for (const position of positions) {
      const refs = await ask<vscode.Location[]>('vscode.executeReferenceProvider', uri, position);
      for (const ref of refs ?? []) {
        const key = `${ref.uri.toString()}#${ref.range.start.line}:${ref.range.start.character}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const from = ref.uri.scheme === 'file' ? relativeInside(root, ref.uri.fsPath) : undefined;
        if (!from || from === target || importLines.has(`${from}:${ref.range.start.line + 1}`)) continue;
        uses.set(from, (uses.get(from) ?? 0) + 1);
      }
    }
    return uses;
  }

  /**
   * Whether a language server answers for `languageId`, asking with `uri`, which gave no symbols: decided the first time,
   * by asking again until one answers or LANGUAGE_START_MS passes. (A first file that declares nothing makes the
   * language look unanswered; that is rare, since an imported file declares what it is imported for.)
   */
  private answers(languageId: string, uri: vscode.Uri): Promise<boolean> {
    let known = this.languages.get(languageId);
    if (!known) {
      known = (async () => {
        for (const until = Date.now() + LANGUAGE_START_MS; Date.now() < until;) {
          await new Promise((r) => setTimeout(r, 250));
          if ((await documentSymbols(uri)).length) return true;
        }
        return false;
      })();
      this.languages.set(languageId, known);
    }
    return known;
  }
}

/** How long a language server may take to start answering for a language, the first time one of its files is asked. */
const LANGUAGE_START_MS = 5000;

/** Where to ask for references of a symbol: its name, and its members' names if it is a container. */
function symbolPositions(symbol: vscode.DocumentSymbol | vscode.SymbolInformation): vscode.Position[] {
  if (!('selectionRange' in symbol)) return [symbol.location.range.start]; // flat SymbolInformation: no nesting
  const own = [symbol.selectionRange.start];
  if (!CONTAINERS.has(symbol.kind)) return own;
  return [...own, ...symbol.children.map((c) => c.selectionRange.start)];
}

/** The symbols a file declares, as its language server reports them; none if there is no language server. */
async function documentSymbols(uri: vscode.Uri): Promise<(vscode.DocumentSymbol | vscode.SymbolInformation)[]> {
  return (await ask<(vscode.DocumentSymbol | vscode.SymbolInformation)[]>('vscode.executeDocumentSymbolProvider', uri)) ?? [];
}

/** A language feature's answer; undefined when no provider answers, or one fails. */
async function ask<T>(command: string, ...args: unknown[]): Promise<T | undefined> {
  try {
    return await vscode.commands.executeCommand<T | undefined>(command, ...args);
  } catch {
    return undefined;
  }
}

/** A result for the page: a cell (from, to) and its uses, null when no language server had data. */
export type CellUses = [from: string, to: string, uses: number | null];

/**
 * Answers a matrix page's requests for uses: one cell at a time, in the order asked (the selected cell first, then the
 * visible ones), posting results in batches. A new request, or an update of the project, stops the one running.
 */
export class UsesFeed {
  private readonly counter: UseCounter;
  private generation = 0;

  constructor(private readonly project: LiveProject, private readonly post: (results: CellUses[]) => void) {
    this.counter = new UseCounter(project.project);
  }

  /** After an update: what was counted may be wrong now. */
  reset(): void {
    this.generation++;
    this.counter.clear();
  }

  async request(cells: readonly [string, string][]): Promise<void> {
    const generation = ++this.generation;
    const byKey = new Map(this.project.dsm.cells.map((c) => [`${c.from}\0${c.to}`, c]));
    let batch: CellUses[] = [];
    let sent = Date.now();
    for (const [from, to] of cells) {
      const cell = byKey.get(`${from}\0${to}`);
      if (!cell) continue;
      const uses = await cellUses((target) => this.counter.usesOf(target), cell.edges);
      if (generation !== this.generation) return;
      batch.push([from, to, uses ?? null]);
      if (Date.now() - sent >= 100) {
        this.post(batch);
        batch = [];
        sent = Date.now();
      }
    }
    if (batch.length) this.post(batch);
  }
}
