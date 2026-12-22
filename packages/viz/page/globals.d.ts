// What the page scripts find on window: the matrix renderHtml() inlines, and the host's client (live.js or vscode.js)
// when it has one. In a VS Code webview, also acquireVsCodeApi.
import type { Dsm, DsmCell, DsmEdge, DsmNode, Violation } from '@plumbline/core';
import type { containsPath, covers, hasGlob, matchGlob } from '@plumbline/core/glob';
import type { LiveEvents } from '../src/events.js';

declare global {
  /** What the Details panel reads from the matrix page (page/details.js): its state as it is now, and its helpers. */
  interface DetailsPage {
    state(): {
      dsm: Dsm;
      nodes: Map<string, DsmNode>;
      cells: Map<string, DsmCell>;
      shown: Map<string, DsmCell & { derived?: true }>;
      weightKind: 'imports' | 'uses';
    };
    esc(s: unknown): string;
    fileLabel(path: string, name: string, cls?: string, line?: number): string;
    cellKey(from: string, to: string): string;
    usesText(cell: DsmCell): string;
  }
  /** The Details panel's HTML for each kind of selection (page/details.js). */
  interface Details {
    path(path: string): string;
    /** `hasImports`: the pair has imports, so its uses are worth counting. */
    pair(from: string, to: string): { html: string; hasImports: boolean };
    /** Null when the layers do not declare the glob. */
    glob(pattern: string, matches: string[], violations: Violation[]): string | null;
    violation(v: Violation): string;
    violationLabel(v: Violation): string;
    errorsFirst(list: Violation[]): Violation[];
  }
  /** VS Code webviews only; callable once per page. */
  function acquireVsCodeApi(): { getState(): unknown; setState(state: unknown): void; postMessage(message: unknown): void };
  interface Window {
    __DSM__: Dsm;
    pathMatch: { containsPath: typeof containsPath; covers: typeof covers; hasGlob: typeof hasGlob; matchGlob: typeof matchGlob };
    /** The matrix's cells for the paths in view, keyed by `key` (page/cells.js). */
    /** The Details panel's HTML, for the page it describes (page/details.js). */
    matrixDetails(page: DetailsPage): Details;
    matrixImportTarget(edge: DsmEdge & { via?: string[] }): string;
    matrixEdgeKey(edge: DsmEdge): string;
    matrixCells(dsm: Dsm, paths: string[], key: (from: string, to: string) => string): Map<string, DsmCell & { derived?: true }>;
    livePage?: {
      on<K extends keyof LiveEvents>(event: K, fn: (data: LiveEvents[K]) => void): void;
      onStatus(fn: (status: 'live' | 'reconnecting') => void): void;
      /** Where the page keeps its choices, when not in localStorage. */
      storage?: { get(key: string): string | null; set(key: string, value: string): void };
      /** Where the host can count uses: asks for these cells (from, to), the first first, replacing earlier requests.
       * The answers come as `uses` events. `fresh`: count again rather than reuse earlier counts. */
      requestUses?(cells: [from: string, to: string][], fresh: boolean): void;
    };
  }
}
