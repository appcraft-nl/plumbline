import { readFileSync } from 'node:fs';
import type { Dsm } from '@plumbline/core';

export type { LiveEvents } from './events.js';

export interface RenderOptions {
  title?: string;
  /** Served by `plumbline watch`: the page follows the server's `dsm` events (page/live.js). Else a static snapshot. */
  live?: boolean;
}

// The page's files (page/), read on first use. They ship with the package next to dist/.
let files: { html: string; css: string; js: string; live: string } | undefined;
const page = () => {
  const read = (name: string) => readFileSync(new URL(`../page/${name}`, import.meta.url), 'utf8');
  return (files ??= { html: read('index.html'), css: read('styles.css'), js: read('client.js'), live: read('live.js') });
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// Script text in an inline <script>: `</script` (or `<!--`) inside it would end it early.
const inlineScript = (js: string) => `<script>\n${js.replace(/<(?=\/script|!--)/gi, '\\u003c')}</script>`;

// Replaces every `marker` in page/index.html. A missing one throws, rather than leaving a page that fetches files it can't.
const fill = (html: string, marker: string, text: string) => {
  if (!html.includes(marker)) throw new Error(`page/index.html has no ${marker}`);
  return html.replaceAll(marker, () => text); // a function, so `$` in the text is never a replacement pattern
};

/** A single HTML file with the matrix, violations and import details. No network access needed. */
export function renderHtml(dsm: Dsm, options: RenderOptions = {}): string {
  const { html, css, js, live } = page();
  const title = escapeHtml(options.title ?? 'Plumbline dependency matrix');
  const data = `<script>window.__DSM__ = ${JSON.stringify(dsm).replace(/</g, '\\u003c')};</script>`;
  const parts: [marker: string, text: string][] = [
    ['{{title}}', title],
    ['<link rel="stylesheet" href="styles.css">', `<style>\n${css}</style>`],
    ['<!-- data -->', data],
    ['<!-- live -->', options.live ? inlineScript(live) : ''],
    ['<script src="client.js"></script>', inlineScript(js)],
  ];
  return parts.reduce((out, [marker, text]) => fill(out, marker, text), html);
}
