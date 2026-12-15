import type { Dsm } from '@plumbline/core';
import { CLIENT_SCRIPT } from './client.js';
import { STYLES } from './styles.js';

export interface RenderOptions {
  title?: string;
  /** Poll this URL for a fresh DSM (used by `plumbline watch --serve`). */
  liveUrl?: string;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A single HTML file with the matrix, violations and import details. No network access needed. */
export function renderHtml(dsm: Dsm, options: RenderOptions = {}): string {
  const title = options.title ?? 'Plumbline dependency matrix';
  const data = JSON.stringify(dsm).replace(/</g, '\\u003c');
  const live = JSON.stringify(options.liveUrl ?? null);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
</head>
<body>
<header>
  <div class="brand"><span class="mark" aria-hidden="true"></span><h1>${escapeHtml(title)}</h1></div>
  <div id="stats" class="stats"></div>
</header>
<main>
  <section class="matrix-wrap" aria-label="Dependency matrix">
    <div class="toolbar">
      <input id="filter" type="search" placeholder="Filter modules" aria-label="Filter modules">
      <label><input id="showWeights" type="checkbox" checked> Weights</label>
      <span class="legend"><i class="sw dep"></i>Dependency <i class="sw warn"></i>Warning or cycle <i class="sw err"></i>Violation</span>
    </div>
    <p class="hint">Each row depends on the columns marked in it. Ordered so dependencies point right of the diagonal: anything left of it points upward.</p>
    <div class="scroller"><table id="matrix"></table></div>
  </section>
  <aside>
    <section id="detail" class="panel"><h2>Details</h2><p class="muted">Click a cell or a violation.</p></section>
    <section class="panel"><h2>Violations</h2><ul id="violations" class="vlist"></ul></section>
  </aside>
</main>
<script>window.__DSM__ = ${data}; window.__LIVE__ = ${live};</script>
<script>${CLIENT_SCRIPT}</script>
</body>
</html>
`;
}
