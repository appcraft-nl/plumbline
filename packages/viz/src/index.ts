import { readFileSync } from 'node:fs';
import type { Dsm } from '@plumbline/core';

export interface RenderOptions {
  title?: string;
  /**
   * A script that defines `window.livePage` (live-page's LIVE_CLIENT): the page then follows the server's `dsm` events.
   * Without it the page is a static snapshot.
   */
  liveClient?: string;
}

// The page's files (page/), read on first use. They ship with the package next to dist/.
let files: { html: string; css: string; js: string } | undefined;
const page = () => {
  const read = (name: string) => readFileSync(new URL(`../page/${name}`, import.meta.url), 'utf8');
  return (files ??= { html: read('index.html'), css: read('styles.css'), js: read('client.js') });
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Script text in an inline <script>: `</script` (or `<!--`) inside it would end it early.
const inlineScript = (js: string) => `<script>\n${js.replace(/<(?=\/script|!--)/gi, '\\u003c')}</script>`;

/** A single HTML file with the matrix, violations and import details. No network access needed. */
export function renderHtml(dsm: Dsm, options: RenderOptions = {}): string {
  const { html, css, js } = page();
  const title = escapeHtml(options.title ?? 'Plumbline dependency matrix');
  const data = `<script>window.__DSM__ = ${JSON.stringify(dsm).replace(/</g, '\\u003c')};</script>`;
  // Function replacements, so `$` in the inserted text is never read as a replacement pattern.
  return html
    .replaceAll('{{title}}', () => title)
    .replace('<link rel="stylesheet" href="styles.css">', () => `<style>\n${css}</style>`)
    .replace('<!-- data -->', () => data + (options.liveClient ? '\n' + inlineScript(options.liveClient) : ''))
    .replace('<script src="client.js"></script>', () => inlineScript(js));
}
