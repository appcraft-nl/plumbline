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
  type PageEvent = Partial<Omit<PointerEvent & KeyboardEvent, 'target'>> & { target?: Button };
  const listeners = new Map<string, (event: PageEvent) => void>();
  const listen = (id: string, type: string, handler: (event: PageEvent) => void) => listeners.set(id + ':' + type, handler);
  const dispatch = (id: string, type: string, event: PageEvent = {}) => listeners.get(id + ':' + type)?.(event);
  const element = (id: string) => ({
    innerHTML: '', value: '', checked: true,
    addEventListener(type: string, handler: (event: PageEvent) => void) { listen(id, type, handler); },
    querySelector(selector: string) {
      if (selector.startsWith('thead ')) return columnButton;
      if (selector.startsWith('tbody ')) return rowButton;
      return null;
    },
  });
  const matrixClasses = new Map<string, Set<string>>();
  function matrixItem(selector: string) {
    let classes = matrixClasses.get(selector);
    if (!classes) matrixClasses.set(selector, classes = new Set());
    const current = classes;
    return Object.assign(new Button({}), { classList: {
      add(...names: string[]) { names.forEach((name) => current.add(name)); },
      remove(...names: string[]) { names.forEach((name) => current.delete(name)); },
    } });
  }
  const matrixElement = element('matrix');
  const matrix = {
    ...matrixElement,
    querySelector(selector: string) {
      if (selector.startsWith('tr[')) return matrixItem(selector);
      return matrixElement.querySelector(selector);
    },
    querySelectorAll(selector: string) {
      if (selector.startsWith('[data-col=')) return [matrixItem(selector)];
      const classes = selector.split(',').map((name) => name.slice(1));
      return [...matrixClasses].filter(([, names]) => classes.some((name) => names.has(name)))
        .map(([key]) => matrixItem(key));
    },
  };
  const filter = element('filter');
  const detail = element('detail');
  const doc = element('document');
  const layoutStyle = new Map<string, string>();
  const handleAttributes = new Map<string, string>();
  let capturedPointer: number | undefined;
  const elements: Record<string, ReturnType<typeof element> & Record<string, unknown>> = {
    matrix, detail, filter,
    'matrix-layout': { ...element('matrix-layout'), style: { setProperty: layoutStyle.set.bind(layoutStyle) } },
    'sidebar-resize': {
      ...element('sidebar-resize'),
      setAttribute: handleAttributes.set.bind(handleAttributes),
      setPointerCapture(pointerId: number) { capturedPointer = pointerId; },
      hasPointerCapture(pointerId: number) { return capturedPointer === pointerId; },
    },
  };
  const viewport = { clientWidth: 1200 };
  const context = {
    window: element('window'),
    document: { ...doc, documentElement: viewport, getElementById: (id: string) => elements[id] ?? element(id) },
    localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
    EventSource: class { addEventListener() {} },
    Element: Button, HTMLButtonElement: Button, fetch,
  };
  for (const match of renderHtml(data, { live }).matchAll(/<script>([\s\S]*?)<\/script>/g)) runInNewContext(match[1], context);
  const click = (target: Button) => {
    dispatch('matrix', 'click', { target });
    dispatch('document', 'click', { target });
  };
  const resizeViewport = (width: number) => {
    viewport.clientWidth = width;
    dispatch('window', 'resize');
  };
  return {
    Button, columnButton, rowButton, storage, matrix, detail, click, fetch, filter, matrixClasses,
    layoutStyle, handleAttributes, dispatch, resizeViewport,
    releasePointer() { capturedPointer = undefined; },
  };
}

describe('renderHtml', () => {
  it('writes one self-contained page: styles, data and script inlined', () => {
    const html = renderHtml(dsm, { title: 'A & $& B' });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<title>A &#38; $&#38; B</title>'); // escaped, and `$&` is not a replacement pattern
    expect(html).toMatch(/<style>[^<]*--dep:/);
    expect(html).toContain('window.__DSM__ = {');
    expect(html).toContain('ui\\u003c/script>'); // data can't close the script element
    expect(html).toMatch(/<script>\n\/\/ The matrix page[^<]*let dsm = window.__DSM__;/);
    expect(html).not.toMatch(/<link|<script src/); // nothing to fetch
    expect(html).not.toContain('EventSource');
  });

  it('adds the live client before the page script when served live', () => {
    const html = renderHtml(dsm, { live: true });
    const live = html.indexOf("new EventSource('/events')");
    expect(live).toBeGreaterThan(-1);
    expect(live).toBeLessThan(html.indexOf('let dsm = window.__DSM__'));
    expect(html).not.toContain('<!-- live -->');
  });

  it('reloads only when the server sends a different version', () => {
    const listeners = new Map<string, (event: { data: string }) => void>();
    const reload = vi.fn();
    const html = renderHtml(dsm, { live: true });
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
      .find((match) => match[1].includes("new EventSource('/events')"))![1];
    runInNewContext(script, {
      EventSource: class { addEventListener = listeners.set.bind(listeners); },
      document: { getElementById() {}, addEventListener() {} },
      location: { reload }, window: {},
    });
    const version = (value: string) => listeners.get('version')!({ data: JSON.stringify(value) });

    version('a');
    version('a');
    expect(reload).not.toHaveBeenCalled();
    version('b');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])('resizes the sidebar by dragging the separator (live: %s)', (live) => {
    const { dispatch, layoutStyle, handleAttributes, releasePointer } = renderPage(dsm, live);
    const pointer = { pointerId: 1, isPrimary: true, button: 0 };
    const dragTo = (clientX: number) => dispatch('sidebar-resize', 'pointermove', { ...pointer, clientX });

    expect(renderHtml(dsm, { live })).toMatch(/id="sidebar-resize"[^>]*role="separator"[^>]*aria-controls="sidebar"/);
    expect(layoutStyle.get('--sidebar-width')).toBe('360px');
    dragTo(740);
    expect(layoutStyle.get('--sidebar-width')).toBe('360px');

    dispatch('sidebar-resize', 'pointerdown', { ...pointer, clientX: 800 });
    dragTo(740);
    expect(layoutStyle.get('--sidebar-width')).toBe('420px');
    expect(handleAttributes.get('aria-valuenow')).toBe('420');
    dragTo(400);
    expect(layoutStyle.get('--sidebar-width')).toBe('600px');
    dragTo(1000);
    expect(layoutStyle.get('--sidebar-width')).toBe('240px');
    releasePointer();
    dragTo(740);
    expect(layoutStyle.get('--sidebar-width')).toBe('240px');
  });

  it('resizes the sidebar by keyboard and clamps it when the viewport shrinks', () => {
    const { dispatch, layoutStyle, handleAttributes, resizeViewport } = renderPage(dsm);
    const preventDefault = vi.fn();
    const press = (key: string) => dispatch('sidebar-resize', 'keydown', { key, preventDefault });

    press('Tab');
    expect(preventDefault).not.toHaveBeenCalled();
    press('ArrowLeft');
    expect(layoutStyle.get('--sidebar-width')).toBe('380px');
    press('ArrowRight');
    expect(layoutStyle.get('--sidebar-width')).toBe('360px');
    press('Home');
    expect(layoutStyle.get('--sidebar-width')).toBe('240px');
    press('End');
    expect(layoutStyle.get('--sidebar-width')).toBe('600px');
    expect(preventDefault).toHaveBeenCalledTimes(4);
    resizeViewport(1050);
    expect(handleAttributes.get('aria-valuemax')).toBe('525');
    expect(layoutStyle.get('--sidebar-width')).toBe('525px');
    resizeViewport(1200);
    expect(layoutStyle.get('--sidebar-width')).toBe('600px');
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
        { from: 'index.ts', to: 'lib', weight: 1, edges: [{ from: 'index.ts', to: 'lib/shared.ts', line: 3 }] },
        { from: 'lib', to: 'index.ts', weight: 1, edges: [{ from: 'lib/shared.ts', to: 'index.ts', line: 7 }] },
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
      cells: [{ from: 'index.ts', to, weight: 1, edges: [{ from: 'index.ts', to: targetPath, line: 8 }] }],
    };
    const { Button, click, detail } = renderPage(tree);
    click(new Button({ pair: '0', row: '1' }));
    expect(detail.innerHTML).toContain('1 import');
    expect(detail.innerHTML).toContain('>index.ts:8</button>');
    expect(detail.innerHTML.split('>' + targetPath + '</button>')).toHaveLength(2);
    expect(detail.innerHTML.includes('>index.ts</button>')).toBe(summary);
    expect(detail.innerHTML.includes('<b>lib</b>')).toBe(summary);
  });

  it('lets expanded paths in different branches show their own import evidence', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [
        { path: 'app', kind: 'folder', files: 1, children: [
          { path: 'app/index.ts', kind: 'file', children: [], files: 1 },
        ] },
        { path: 'lib', kind: 'folder', files: 2, children: [
          { path: 'lib/shared.ts', kind: 'file', children: [], files: 1 },
          { path: 'lib/other.ts', kind: 'file', children: [], files: 1 },
        ] },
      ],
      cells: [{
        from: 'app', to: 'lib', weight: 2,
        edges: [{ from: 'app/index.ts', to: 'lib/shared.ts', line: 8 }, { from: 'app/index.ts', to: 'lib/other.ts', line: 12 }],
      }],
    };
    const { Button, matrix, click, detail } = renderPage(tree);

    expect(matrix.innerHTML).toMatch(/data-pair="1"[^>]*aria-label="app\/index\.ts → lib\/shared\.ts/);
    click(new Button({ pair: '1', row: '3' }));
    expect(detail.innerHTML).toContain('>app/index.ts:8</button>');
    expect(detail.innerHTML).toContain('>lib/shared.ts</button>');
    expect(detail.innerHTML).not.toContain('lib/other.ts');

    click(new Button({ pair: '2', row: '1' }));
    expect(detail.innerHTML).toContain('No imports.');
  });

  it('keeps the selected row and column highlighted independently of hover and visible indices', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [
        { path: 'app', kind: 'folder', files: 1, children: [
          { path: 'app/index.ts', kind: 'file', children: [], files: 1 },
        ] },
        { path: 'lib.ts', kind: 'file', children: [], files: 1 },
      ],
    };
    const { Button, click, dispatch, filter, matrixClasses } = renderPage(tree);
    const expectPair = (row: number, col: number) => {
      expect(matrixClasses.get(`tr[data-row="${row}"]`)).toContain('sel-row');
      expect(matrixClasses.get(`[data-col="${col}"]`)).toContain('sel-col');
      expect(matrixClasses.get(`tr[data-row="${row}"] td[data-col="${col}"]`)).toContain('sel');
    };

    click(new Button({ pair: '0', row: '2' }));
    expectPair(2, 0);
    dispatch('matrix', 'mouseleave');
    expectPair(2, 0);
    click(new Button({ folder: '0' }));
    expectPair(1, 0);
    expect(matrixClasses.get('tr[data-row="2"]')).not.toContain('sel-row');

    filter.value = 'lib';
    dispatch('filter', 'input');
    expect(matrixClasses.get('[data-col="0"]')).not.toContain('sel-col');
    filter.value = '';
    dispatch('filter', 'input');
    expectPair(1, 0);

    click(new Button({ pair: '1', row: '0' }));
    expectPair(0, 1);
    expect(matrixClasses.get('tr[data-row="1"]')).not.toContain('sel-row');
    expect(matrixClasses.get('[data-col="0"]')).not.toContain('sel-col');
    click(new Button({ file: 'lib.ts' }));
    expect([...matrixClasses.values()].flatMap((classes) => [...classes])).toEqual([]);
  });

  it('promotes both a hidden cell endpoint and a hidden file selection to their visible folder', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [
        { path: 'app', kind: 'folder', files: 2, children: [
          { path: 'app/index.ts', kind: 'file', children: [], files: 1 },
          { path: 'app/helper.ts', kind: 'file', children: [], files: 1 },
        ] },
        { path: 'lib.ts', kind: 'file', children: [], files: 1 },
      ],
      cells: [{
        from: 'app', to: 'lib.ts', weight: 2,
        edges: [{ from: 'app/index.ts', to: 'lib.ts', line: 8 }, { from: 'app/helper.ts', to: 'lib.ts', line: 12 }],
      }],
    };
    const { Button, click, dispatch, filter, matrixClasses, detail } = renderPage(tree);

    click(new Button({ pair: '1', row: '3' }));
    expect(detail.innerHTML).not.toContain('app/helper.ts');
    click(new Button({ folder: '0' }));
    expect(matrixClasses.get('[data-col="0"]')).toContain('sel-col');
    expect(matrixClasses.get('tr[data-row="1"] td[data-col="0"]')).toContain('sel');
    expect(detail.innerHTML).toContain('<b>app</b>');
    expect(detail.innerHTML).toContain('app/helper.ts:12');

    click(new Button({ folder: '0' }));
    expect(matrixClasses.get('tr[data-row="3"] td[data-col="0"]')).toContain('sel');
    click(new Button({ pair: '1', row: '3' }));
    filter.value = 'helper';
    dispatch('filter', 'input');
    expect(matrixClasses.get('[data-col="0"]')).toContain('sel-col');
    expect(detail.innerHTML).toContain('<b>app</b>');
    filter.value = '';
    dispatch('filter', 'input');
    expect(matrixClasses.get('tr[data-row="3"] td[data-col="0"]')).toContain('sel');

    click(new Button({ file: 'app%2Findex.ts' }));
    click(new Button({ folder: '0' }));
    expect(detail.innerHTML).toContain('<b>app</b>');
    expect(detail.innerHTML).toContain('app/helper.ts:12');
    expect(matrixClasses.get('[data-col="0"]')).toContain('sel-col');
    expect(matrixClasses.get('tr[data-row="0"]')).toContain('sel-row');
  });

  it('promotes both endpoints to the nearest visible ancestor when collapsing nested folders', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [{ path: 'app', kind: 'folder', files: 2, children: [
        { path: 'app/src', kind: 'folder', files: 2, children: [
          { path: 'app/src/index.ts', kind: 'file', children: [], files: 1 },
          { path: 'app/src/helper.ts', kind: 'file', children: [], files: 1 },
        ] },
      ] }],
      cells: [{
        from: 'app/src/index.ts', to: 'app/src/helper.ts', weight: 1,
        edges: [{ from: 'app/src/index.ts', to: 'app/src/helper.ts', line: 8 }],
      }],
    };
    const { Button, click, matrixClasses, detail } = renderPage(tree);

    click(new Button({ pair: '2', row: '3' }));
    click(new Button({ folder: '1' }));
    expect(matrixClasses.get('tr[data-row="1"] td[data-col="1"]')).toContain('sel');
    expect(detail.innerHTML).toContain('<b>app/src</b> → <b>app/src</b>');
    expect(detail.innerHTML).toContain('app/src/index.ts:8');

    click(new Button({ folder: '0' }));
    expect(matrixClasses.get('tr[data-row="0"] td[data-col="0"]')).toContain('sel');
    expect(detail.innerHTML).toContain('<b>app</b> → <b>app</b>');
  });
});
