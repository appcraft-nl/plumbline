// The matrix page in a real DOM, for the page's tests: a minimal matrix to build on, and renderPage().
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { afterEach, vi } from 'vitest';
import type { Dsm, DsmNode } from '@plumbline/core';
import { renderHtml, type PageHost } from '../src/index.js';
export const dsm: Dsm = {
  root: '/example', generatedAt: 't', stats: { files: 1, folders: 0, dependencies: 0, externalImports: 0, errors: 0, warnings: 0 },
  nodes: [{ path: 'ui</script><b>', kind: 'file', children: [], files: 1 }], cells: [], violations: [], cycles: [], hints: [], layers: [],
};

export const pageFile = (name: string) => readFileSync(new URL(`../page/${name}`, import.meta.url), 'utf8');
/** The page's inline scripts, unescaped. */
export const scripts = (html: string) => [...html.matchAll(/<script[^>]*>\n([\s\S]*?)<\/script>/g)].map((m) => m[1].replaceAll('\\u003c', '<'));

const windows: Window[] = [];
afterEach(async () => {
  for (const w of windows.splice(0)) await w.happyDOM.close();
});

/**
 * The rendered page in a real DOM (happy-dom), its scripts run, with fetch, the live event stream and the VS Code
 * webview API stubbed. `vscodeState` is what the webview's getState() returns at first.
 */
export function renderPage(data: Dsm, live = false, { host = live ? 'live' : 'static', vscodeState }: { host?: PageHost; vscodeState?: unknown } = {}) {
  const window = new Window({
    url: 'http://127.0.0.1/',
    settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true },
  });
  windows.push(window);
  let viewport = 1200;
  Object.defineProperty(window.HTMLHtmlElement.prototype, 'clientWidth', { get: () => viewport, configurable: true });
  const fetch = vi.fn(async () => ({ ok: true }));
  const streams = new Map<string, (event: { data: string }) => void>();
  const reload = vi.fn();
  const vscode = { state: vscodeState, posted: [] as unknown[] };
  Object.assign(window, {
    acquireVsCodeApi: () => ({
      getState: () => vscode.state,
      setState: (state: unknown) => { vscode.state = state; },
      postMessage: (message: unknown) => vscode.posted.push(message),
    }),
    fetch,
    EventSource: class { addEventListener(type: string, fn: (event: { data: string }) => void) { streams.set(type, fn); } },
  });
  Object.defineProperty(window.location, 'reload', { value: reload });
  const { document } = window;
  document.write(renderHtml(data, { host, nonce: host === 'vscode' ? 'n0nce+/=' : undefined }));

  const $ = (selector: string) => {
    const element = document.querySelector(selector);
    if (!element) throw new Error(`No element matches ${selector}`);
    return element as unknown as HTMLElement;
  };
  const matrix = $('#matrix');
  const detail = $('#detail');
  const handle = $('#sidebar-resize');
  const has = (selector: string, name: string) => $('#matrix ' + selector).classList.contains(name);
  return {
    window, document, matrix, detail, handle, fetch, reload, vscode, $, has,
    /** Every element of column `col` carries `name`. */
    column: (col: number, name: string) => [...matrix.querySelectorAll(`[data-col="${col}"]`)].every((el) => el.classList.contains(name)),
    sidebarWidth: () => $('#matrix-layout').style.getPropertyValue('--sidebar-width'),
    storage: () => window.localStorage,
    click: (selector: string) => $(selector).click(),
    /** The cell button in column `col` of row `row`. */
    cell: (col: number, row: number) => `#matrix tr[data-row="${row}"] button[data-pair="${col}"]`,
    filter(value: string) {
      const input = $('#filter') as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new window.Event('input') as unknown as Event);
    },
    pointer(type: string, clientX: number) {
      handle.dispatchEvent(new window.PointerEvent(type, { pointerId: 1, isPrimary: true, button: 0, clientX }) as unknown as Event);
    },
    key(key: string) {
      const event = new window.KeyboardEvent('keydown', { key, cancelable: true });
      handle.dispatchEvent(event as unknown as Event);
      return event.defaultPrevented;
    },
    resizeViewport(width: number) {
      viewport = width;
      window.dispatchEvent(new window.Event('resize'));
    },
    send: (event: string, value: unknown) => streams.get(event)!({ data: JSON.stringify(value) }),
    /** A message from the VS Code extension to its webview. */
    post: (message: unknown) => window.dispatchEvent(new window.MessageEvent('message', { data: message })),
  };
}

