import { describe, expect, it } from 'vitest';
import type { Dsm } from '@plumbline/core';
import { renderHtml } from '../src/index.js';

const dsm: Dsm = {
  root: '/example', generatedAt: 't', stats: { files: 1, folders: 0, dependencies: 0, externalImports: 0, errors: 0, warnings: 0 },
  nodes: [{ path: 'ui</script><b>', kind: 'file', children: [], files: 1 }], cells: [], violations: [], cycles: [], hints: [],
};

describe('renderHtml', () => {
  it('writes one self-contained page: styles, data and script inlined', () => {
    const html = renderHtml(dsm, { title: 'A & $& B' });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<title>A &#38; $&#38; B</title>'); // escaped, and `$&` is not a replacement pattern
    expect(html).toMatch(/<style>[^<]*--dep:/);
    expect(html).toContain('window.__DSM__ = {');
    expect(html).toContain('ui\\u003c/script>'); // data can't close the script element
    expect(html).toMatch(/<script>\n\/\/ The matrix page[^<]*var dsm = window.__DSM__;/);
    expect(html).not.toMatch(/<link|<script src/); // nothing to fetch
    expect(html).not.toContain('EventSource');
  });

  it('adds the live client before the page script when served live', () => {
    const html = renderHtml(dsm, { live: true });
    const live = html.indexOf("new EventSource('/events')");
    expect(live).toBeGreaterThan(-1);
    expect(live).toBeLessThan(html.indexOf('var dsm = window.__DSM__'));
    expect(html).not.toContain('<!-- live -->');
  });
});
