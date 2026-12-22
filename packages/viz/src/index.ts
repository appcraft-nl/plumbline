import { readFileSync } from 'node:fs';
import type { Dsm } from '@plumbline/core';

export type { LiveEvents } from './events.js';

/**
 * Who serves the page. `static`: a snapshot with no server (the default). `live`: `plumbline watch`, whose `dsm` events
 * the page follows (page/live.js). `vscode`: a VS Code webview, fed by the extension's messages (page/vscode.js).
 */
export type PageHost = 'static' | 'live' | 'vscode';

export interface RenderOptions {
  title?: string;
  host?: PageHost;
  /**
   * Required for the `vscode` host, whose webview needs a Content Security Policy: the page's inline scripts and styles
   * carry this nonce and the policy allows nothing else. A fresh random value for each page.
   */
  nonce?: string;
}

// The page's files (page/), read on first use. They ship with the package next to dist/.
const cache = new Map<string, string>();
const asset = (name: string) => {
  let text = cache.get(name);
  if (text === undefined) cache.set(name, (text = readFileSync(new URL(name, import.meta.url), 'utf8')));
  return text;
};

const page = (name: string) => asset(`../page/${name}`);

// What each host adds to the page: a script that defines window.livePage, and styles of its own.
const HOSTS: Record<PageHost, { script?: string; styles?: string }> = {
  static: {},
  live: { script: 'live.js' },
  vscode: { script: 'vscode.js', styles: 'vscode.css' },
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Replaces every `marker` in page/index.html. A missing one throws, rather than leaving a page that fetches files it can't.
const fill = (html: string, marker: string, text: string) => {
  if (!html.includes(marker)) throw new Error(`page/index.html has no ${marker}`);
  return html.replaceAll(marker, () => text); // a function, so `$` in the text is never a replacement pattern
};

/** A single HTML file with the matrix, violations and import details. No network access needed. */
export function renderHtml(dsm: Dsm, options: RenderOptions = {}): string {
  const host = HOSTS[options.host ?? 'static'];
  const { nonce } = options;
  if (options.host === 'vscode' && !nonce) throw new Error('renderHtml: the vscode host needs a nonce');
  if (nonce !== undefined && !/^[A-Za-z0-9+/=_-]+$/.test(nonce)) throw new Error('renderHtml: a nonce is base64 text');
  const attrs = nonce ? ` nonce="${nonce}"` : '';
  // Script text in an inline <script>: `</script` (or `<!--`) inside it would end it early.
  const script = (js: string) => `<script${attrs}>\n${js.replace(/<(?=\/script|!--)/gi, '\\u003c')}</script>`;
  // Inline style attributes (cell strength, tree depth) need 'unsafe-inline' for attributes only; they can't run code.
  const csp = nonce
    ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-${nonce}'; ` +
      `style-src 'nonce-${nonce}'; style-src-attr 'unsafe-inline'">`
    : '';
  const title = escapeHtml(options.title ?? 'Plumbline dependency matrix');
  const data = `window.__DSM__ = ${JSON.stringify(dsm).replace(/</g, '\\u003c')};`;
  const css = page('styles.css') + (host.styles ? page(host.styles) : '');
  const parts: [marker: string, text: string][] = [
    ['<!-- csp -->', csp],
    ['{{title}}', title],
    ['<link rel="stylesheet" href="styles.css">', `<style${attrs}>\n${css}</style>`],
    ['<!-- data -->', `<script${attrs}>${data}</script>`],
    ['<!-- host -->', host.script ? script(page(host.script)) : ''],
    ['<!-- path-match -->', script(asset('../dist/path-match.iife.js'))],
    ['<script src="cells.js"></script>', script(page('cells.js'))],
    ['<script src="details.js"></script>', script(page('details.js'))],
    ['<script src="client.js"></script>', script(page('client.js'))],
  ];
  return parts.reduce((out, [marker, text]) => fill(out, marker, text), page('index.html'));
}
