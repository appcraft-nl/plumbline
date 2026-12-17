import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import type { Dsm } from '@plumbline/core';
import { renderHtml } from '../src/index.js';

const dsm: Dsm = {
  root: '/example', generatedAt: 't', stats: { files: 1, folders: 0, dependencies: 0, externalImports: 0, errors: 0, warnings: 0 },
  nodes: [{ path: 'ui</script><b>', kind: 'file', children: [], files: 1 }], cells: [], violations: [], cycles: [], hints: [],
};

function renderPage(data: Dsm, live = false) {
  class Button {
    focus = vi.fn();
    constructor(public dataset: Record<string, string>, private column = false) {}
    closest(selector: string) {
      if (selector === 'thead') return this.column ? {} : null;
      if (selector === 'button[data-open-file]' && !this.dataset.openFile) return null;
      return this;
    }
  }
  const columnButton = new Button({ folder: '0' }, true);
  const rowButton = new Button({ folder: '0' });
  const storage = new Map<string, string>();
  const fetch = vi.fn(async () => ({ ok: true }));
  const listeners = new Map<string, (event: { target: Button }) => void>();
  const element = (id: string) => ({
    innerHTML: '', value: '', checked: true,
    addEventListener(type: string, handler: (event: { target: Button }) => void) { listeners.set(id + ':' + type, handler); },
    querySelector(selector: string) {
      if (selector.startsWith('thead ')) return columnButton;
      if (selector.startsWith('tbody ')) return rowButton;
      return null;
    },
  });
  const matrix = element('matrix');
  const detail = element('detail');
  const doc = element('document');
  const context = {
    window: {},
    document: { ...doc, getElementById: (id: string) => id === 'matrix' ? matrix : id === 'detail' ? detail : element(id) },
    localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
    EventSource: class { addEventListener() {} },
    Element: Button, HTMLButtonElement: Button, fetch,
  };
  for (const match of renderHtml(data, { live }).matchAll(/<script>([\s\S]*?)<\/script>/g)) runInNewContext(match[1], context);
  const click = (target: Button) => {
    listeners.get('matrix:click')?.({ target });
    listeners.get('document:click')?.({ target });
  };
  return { Button, columnButton, rowButton, storage, matrix, detail, click, fetch };
}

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

  it('collapses and expands both axes from a column header', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [{ path: 'src', kind: 'folder', files: 1, children: [
        { path: 'src/index.ts', kind: 'file', children: [], files: 1 },
      ] }],
    };
    const { columnButton, rowButton, storage, matrix, click } = renderPage(tree);

    expect(matrix.innerHTML.match(/data-folder="0" aria-expanded="true"/g)).toHaveLength(2);
    expect(matrix.innerHTML.match(/--depth:1/g)).toHaveLength(2);
    expect(matrix.innerHTML.match(/>index\.ts<\//g)).toHaveLength(2);
    click(columnButton);
    expect(matrix.innerHTML.match(/data-folder="0" aria-expanded="false"/g)).toHaveLength(2);
    expect(matrix.innerHTML).not.toContain('index.ts');
    expect(storage.get('plumbline:folders:/example')).toBe('[["src",false]]');
    expect(columnButton.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(rowButton.focus).not.toHaveBeenCalled();

    click(columnButton);
    expect(matrix.innerHTML.match(/data-folder="0" aria-expanded="true"/g)).toHaveLength(2);
    expect(matrix.innerHTML.match(/>index\.ts<\//g)).toHaveLength(2);
  });

  it('shows incoming and outgoing dependencies from a file label, including folder-level edges', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [
        { path: 'index.ts', kind: 'file', children: [], files: 1 },
        { path: 'lib', kind: 'folder', files: 1, children: [
          { path: 'lib/shared.ts', kind: 'file', children: [], files: 1 },
        ] },
      ],
      cells: [
        { from: 'index.ts', to: 'lib', weight: 1, violations: [], edges: [['index.ts', 'lib/shared.ts', 3]] },
        { from: 'lib', to: 'index.ts', weight: 1, violations: [], edges: [['lib/shared.ts', 'index.ts', 7]] },
      ],
    };
    const { Button, matrix, click, detail, fetch } = renderPage(tree);
    expect(matrix.innerHTML.match(/data-file="index.ts"/g)).toHaveLength(2);
    expect(matrix.innerHTML).not.toContain('data-open-file');
    click(new Button({ file: 'index.ts' }));
    expect(detail.innerHTML).toMatch(/Imports[\s\S]*index\.ts:3[\s\S]*Imported by[\s\S]*lib\/shared\.ts:7/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('opens the editor only from the pencil button in the live matrix', () => {
    const { Button, matrix, detail, click, fetch } = renderPage(dsm, true);
    const path = encodeURIComponent(dsm.nodes[0].path);
    expect(matrix.innerHTML).toContain(`data-file="${path}"`);
    expect(matrix.innerHTML).toContain(`data-open-file="${path}"`);
    click(new Button({ file: path }));
    expect(detail.innerHTML).toContain('No imports.');
    expect(fetch).not.toHaveBeenCalled();
    const details = detail.innerHTML;
    click(new Button({ openFile: path }));
    expect(fetch).toHaveBeenCalledWith('/open-file?path=' + path, { method: 'POST' });
    expect(detail.innerHTML).toBe(details);
  });

  it.each([
    { to: 'shared.ts', kind: 'file', summary: false },
    { to: 'lib', kind: 'folder', summary: true },
  ] as const)('shows import evidence and the expected summary for a $kind cell', ({ to, kind, summary }) => {
    const targetPath = kind === 'folder' ? 'lib/shared.ts' : to;
    const tree: Dsm = {
      ...dsm,
      nodes: [
        { path: 'index.ts', kind: 'file', children: [], files: 1 },
        { path: to, kind, children: kind === 'folder' ? [{ path: targetPath, kind: 'file', children: [], files: 1 }] : [], files: 1 },
      ],
      cells: [{ from: 'index.ts', to, weight: 1, violations: [], edges: [['index.ts', targetPath, 8]] }],
    };
    const { Button, click, detail } = renderPage(tree);
    click(new Button({ pair: '0', row: '1' }));
    expect(detail.innerHTML).toContain('1 import');
    expect(detail.innerHTML).toContain('>index.ts:8</button>');
    expect(detail.innerHTML.split('>' + targetPath + '</button>')).toHaveLength(2);
    expect(detail.innerHTML.includes('>index.ts</button>')).toBe(summary);
    expect(detail.innerHTML.includes('<b>lib</b>')).toBe(summary);
  });
});
