// What the page scripts find on window: the matrix renderHtml() inlines, and the host's client (live.js or vscode.js)
// when it has one. In a VS Code webview, also acquireVsCodeApi.
import type { Dsm } from '@plumbline/core';
import type { LiveEvents } from '../src/events.js';

declare global {
  /** VS Code webviews only; callable once per page. */
  function acquireVsCodeApi(): { getState(): unknown; setState(state: unknown): void; postMessage(message: unknown): void };
  interface Window {
    __DSM__: Dsm;
    livePage?: {
      on<K extends keyof LiveEvents>(event: K, fn: (data: LiveEvents[K]) => void): void;
      onStatus(fn: (status: 'live' | 'reconnecting') => void): void;
      /** Where the page keeps its choices, when not in localStorage. */
      storage?: { get(key: string): string | null; set(key: string, value: string): void };
    };
  }
}
