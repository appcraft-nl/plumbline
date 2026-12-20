// What the page scripts find on window: the matrix renderHtml() inlines, and the host's client (live.js or vscode.js)
// when it has one. In a VS Code webview, also acquireVsCodeApi.
import type { Dsm, DsmCell } from '@plumbline/core';
import type { LiveEvents } from '../src/events.js';

declare global {
  /** VS Code webviews only; callable once per page. */
  function acquireVsCodeApi(): { getState(): unknown; setState(state: unknown): void; postMessage(message: unknown): void };
  interface Window {
    __DSM__: Dsm;
    /** The matrix's cells for the paths in view, keyed by `key` (page/cells.js). */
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
