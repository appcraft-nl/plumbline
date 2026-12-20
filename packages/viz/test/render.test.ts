import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Dsm, DsmNode } from '@plumbline/core';
import { renderHtml, type PageHost } from '../src/index.js';
const dsm: Dsm = {
  root: '/example', generatedAt: 't', stats: { files: 1, folders: 0, dependencies: 0, externalImports: 0, errors: 0, warnings: 0 },
  nodes: [{ path: 'ui</script><b>', kind: 'file', children: [], files: 1 }], cells: [], violations: [], cycles: [], hints: [], layers: [],
};

const pageFile = (name: string) => readFileSync(new URL(`../page/${name}`, import.meta.url), 'utf8');
/** The page's inline scripts, unescaped. */
const scripts = (html: string) => [...html.matchAll(/<script[^>]*>\n([\s\S]*?)<\/script>/g)].map((m) => m[1].replaceAll('\\u003c', '<'));

const windows: Window[] = [];
afterEach(async () => {
  for (const w of windows.splice(0)) await w.happyDOM.close();
});

/**
 * The rendered page in a real DOM (happy-dom), its scripts run, with fetch, the live event stream and the VS Code
 * webview API stubbed. `vscodeState` is what the webview's getState() returns at first.
 */
function renderPage(data: Dsm, live = false, { host = live ? 'live' : 'static', vscodeState }: { host?: PageHost; vscodeState?: unknown } = {}) {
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

describe('renderHtml', () => {
  it('writes one self-contained page: styles, data and the page script inlined', () => {
    const html = renderHtml(dsm, { title: 'A & $& B' });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<title>A &#38; $&#38; B</title>'); // escaped, and `$&` is not a replacement pattern
    expect(html).toContain(`<style>\n${pageFile('styles.css')}`);
    expect(html).toContain('ui\\u003c/script>'); // data can't close the script element
    expect(scripts(html)).toContain(pageFile('cells.js'));
    expect(scripts(html)).toContain(pageFile('client.js'));
    expect(scripts(html)).not.toContain(pageFile('live.js'));
    expect(html).not.toMatch(/<link|<script src/); // nothing to fetch
  });

  it('adds the live client before the page script when served live', () => {
    const inlined = scripts(renderHtml(dsm, { host: 'live' }));
    expect(inlined.indexOf(pageFile('live.js'))).toBeGreaterThan(-1);
    expect(inlined.indexOf(pageFile('live.js'))).toBeLessThan(inlined.indexOf(pageFile('client.js')));
  });

  it('gives a VS Code webview a Content Security Policy that allows only its own nonce', () => {
    const html = renderHtml(dsm, { host: 'vscode', nonce: 'abc+/=' });
    const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/)?.[1];
    expect(csp).toBe("default-src 'none'; script-src 'nonce-abc+/='; style-src 'nonce-abc+/='; style-src-attr 'unsafe-inline'");
    const tags = [...html.matchAll(/<(script|style)\b[^>]*>/g)].map((m) => m[0]);
    expect(tags).toHaveLength(5); // styles, data, vscode.js, cells.js, client.js
    expect(tags.every((tag) => tag.includes(' nonce="abc+/="'))).toBe(true);
    expect(html).toContain(pageFile('vscode.css'));
    expect(scripts(html)).toContain(pageFile('vscode.js'));
    expect(scripts(html)).not.toContain(pageFile('live.js'));
  });

  it('refuses a VS Code page without a nonce, or a nonce that could leave its attribute', () => {
    expect(() => renderHtml(dsm, { host: 'vscode' })).toThrow(/nonce/);
    expect(() => renderHtml(dsm, { host: 'vscode', nonce: 'a" onload="x' })).toThrow(/nonce/);
    expect(renderHtml(dsm)).not.toMatch(/Content-Security-Policy|nonce|--vscode-/);
  });

  it('follows the matrix the VS Code extension posts, after telling it the page is ready', () => {
    const { vscode, post, matrix, $ } = renderPage(dsm, false, { host: 'vscode' });
    expect(vscode.posted).toEqual([{ type: 'ready' }]);
    expect(vscode.state).toEqual({ root: '/example' }); // tells the extension what a restored panel shows
    expect($('#stats').textContent).toContain('live');
    post({ event: 'dsm', data: { ...dsm, nodes: [{ path: 'next.ts', kind: 'file', children: [], files: 1 }] } });
    expect(matrix.innerHTML).toContain('next.ts');
    post({ type: 'something else' });
    expect(matrix.innerHTML).toContain('next.ts');
  });

  it('keeps folder choices in the VS Code webview state, where a restored panel finds them', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [{ path: 'src', kind: 'folder', files: 1, children: [{ path: 'src/index.ts', kind: 'file', children: [], files: 1 }] }],
    };
    const first = renderPage(tree, false, { host: 'vscode' });
    first.click('#matrix thead button[data-folder="0"]');
    expect(first.vscode.state).toEqual({ root: '/example', 'plumbline:folders:/example': '[["src",false]]' });
    expect(first.storage().getItem('plumbline:folders:/example')).toBeNull();

    const restored = renderPage(tree, false, { host: 'vscode', vscodeState: first.vscode.state });
    expect(restored.matrix.innerHTML).not.toContain('index.ts');
  });

  it('asks the VS Code extension to open a file, and an import at its line', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [
        { path: 'app/index.ts', kind: 'file', children: [], files: 1 },
        { path: 'lib.ts', kind: 'file', children: [], files: 1 },
      ],
      cells: [{ from: 'app/index.ts', to: 'lib.ts', weight: 1, edges: [{ from: 'app/index.ts', to: 'lib.ts', line: 7 }] }],
    };
    const { vscode, click, cell, detail, fetch } = renderPage(tree, false, { host: 'vscode' });
    click('#matrix tbody button[data-open-file="lib.ts"]');
    click(cell(0, 1));
    const line = detail.querySelector('button[data-open-file="app%2Findex.ts"][data-line="7"]');
    expect(line?.getAttribute('title')).toBe('Open app/index.ts at line 7 in editor');
    (line as unknown as HTMLElement).click();
    expect(vscode.posted.slice(1)).toEqual([{ type: 'open', path: 'lib.ts' }, { type: 'open', path: 'app/index.ts', line: 7 }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reveals the file of the active editor when the extension selects it', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [{ path: 'src', kind: 'folder', files: 1, children: [
        { path: 'src/deep', kind: 'folder', files: 1, children: [{ path: 'src/deep/a.ts', kind: 'file', children: [], files: 1 }] },
        { path: 'src/b.ts', kind: 'file', children: [], files: 1 },
      ] }],
    };
    const { post, click, matrix, detail, filter } = renderPage(tree, false, { host: 'vscode' });
    click('#matrix tbody button[data-folder="0"]'); // collapse src
    filter('b.ts');
    expect(matrix.innerHTML).not.toContain('a.ts');
    post({ event: 'select', data: 'src/deep/a.ts' });
    expect(matrix.querySelector('tbody button[data-file="src%2Fdeep%2Fa.ts"]')).not.toBeNull();
    expect(detail.innerHTML).toContain('<b>src/deep/a.ts</b>');
    post({ event: 'select', data: 'src/missing.ts' }); // not in the matrix: nothing changes
    expect(detail.innerHTML).toContain('<b>src/deep/a.ts</b>');
  });

  describe('weighing cells by uses', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: ['a', 'b', 'c'].map((n) => ({ path: `${n}.ts`, kind: 'file' as const, children: [], files: 1 })),
      cells: [
        { from: 'a.ts', to: 'b.ts', weight: 1, edges: [{ from: 'a.ts', to: 'b.ts', line: 1 }] },
        { from: 'c.ts', to: 'b.ts', weight: 2, edges: [{ from: 'c.ts', to: 'b.ts', line: 1 }, { from: 'c.ts', to: 'b.ts', line: 2 }] },
      ],
    };
    const pick = (page: ReturnType<typeof renderPage>, value: string) => {
      const select = page.$('#weightKind') as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new page.window.Event('change') as unknown as Event);
    };
    const posted = (page: ReturnType<typeof renderPage>) =>
      page.vscode.posted.filter((m) => (m as { type: string }).type === 'uses') as { cells: unknown; fresh: boolean }[];
    const requests = (page: ReturnType<typeof renderPage>) => posted(page).map((m) => m.cells);
    // Row 1 is b.ts: the cells a.ts → b.ts (column 0) and c.ts → b.ts (column 2).
    const label = (page: ReturnType<typeof renderPage>, col: number) => page.$(page.cell(col, 1)).textContent;

    it('is offered only where the host can count uses', () => {
      expect((renderPage(tree).$('#weightKind') as HTMLSelectElement).hidden).toBe(true);
      expect((renderPage(tree, true).$('#weightKind') as HTMLSelectElement).hidden).toBe(true);
      expect((renderPage(tree, false, { host: 'vscode' }).$('#weightKind') as HTMLSelectElement).hidden).toBe(false);
    });

    it('asks for the cells in view, shows them as counting, then shows their uses', () => {
      const page = renderPage(tree, false, { host: 'vscode' });
      expect(requests(page)).toEqual([]);
      pick(page, 'uses');
      expect(requests(page)).toEqual([[['a.ts', 'b.ts'], ['c.ts', 'b.ts']]]);
      expect(label(page, 0)).toBe('…');
      expect(page.has('tr[data-row="1"] td[data-col="0"]', 'pending')).toBe(true);
      expect(page.$('#legend-nolsp').hidden).toBe(false);

      page.post({ event: 'uses', data: [['a.ts', 'b.ts', 7]] });
      expect(label(page, 0)).toBe('7');
      expect(page.$(page.cell(0, 1)).getAttribute('title')).toBe('a.ts → b.ts: 1 imports, 7 uses');
      expect(requests(page)).toHaveLength(1); // an answer is no reason to ask again
      page.post({ event: 'uses', data: [['c.ts', 'b.ts', null]] });
      expect(label(page, 2)).toBe('');
      expect(page.has('tr[data-row="1"] td[data-col="2"]', 'nolsp')).toBe(true);

      pick(page, 'imports');
      expect([label(page, 0), label(page, 2)]).toEqual(['1', '2']);
      expect(page.$('#legend-nolsp').hidden).toBe(true);

      pick(page, 'uses'); // picked again: counted again, not taken from before
      expect(label(page, 0)).toBe('…');
      expect(posted(page).map((m) => m.fresh)).toEqual([true, true]);
    });

    it('asks for the selected cell first, and starts over after an update', () => {
      const page = renderPage(tree, false, { host: 'vscode' });
      pick(page, 'uses');
      page.click(page.cell(2, 1));
      expect(requests(page)[1]).toEqual([['c.ts', 'b.ts'], ['a.ts', 'b.ts']]);
      expect(page.detail.textContent).toContain('2 imports, counting uses');
      page.post({ event: 'uses', data: [['c.ts', 'b.ts', 4], ['a.ts', 'b.ts', 1]] });
      expect(page.detail.textContent).toContain('2 imports, 4 uses');

      page.post({ event: 'dsm', data: tree });
      expect(label(page, 0)).toBe('…');
      expect(posted(page).map((m) => m.fresh)).toEqual([true, false, false]); // the extension forgets its counts on an update
    });

    it('remembers the choice in the webview state', () => {
      const first = renderPage(tree, false, { host: 'vscode' });
      pick(first, 'uses');
      const restored = renderPage(tree, false, { host: 'vscode', vscodeState: first.vscode.state });
      expect((restored.$('#weightKind') as HTMLSelectElement).value).toBe('uses');
      expect(requests(restored)).toHaveLength(1);
    });
  });

  it('carries the data to the page unchanged', () => {
    const { window } = renderPage(dsm);
    expect((window as unknown as { __DSM__: Dsm }).__DSM__).toEqual(dsm);
  });

  it('reloads only when the server sends a different version', () => {
    const { send, reload } = renderPage(dsm, true);
    send('version', 'a');
    send('version', 'a');
    expect(reload).not.toHaveBeenCalled();
    send('version', 'b');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('renders each matrix the server publishes', () => {
    const { send, matrix } = renderPage(dsm, true);
    send('dsm', { ...dsm, nodes: [{ path: 'next.ts', kind: 'file', children: [], files: 1 }] });
    expect(matrix.innerHTML).toContain('next.ts');
  });

  it.each([false, true])('resizes the sidebar by dragging the separator (live: %s)', (live) => {
    const { pointer, sidebarWidth, handle } = renderPage(dsm, live);
    expect(handle.getAttribute('role')).toBe('separator');
    expect(handle.getAttribute('aria-controls')).toBe('sidebar');
    expect(sidebarWidth()).toBe('360px');
    pointer('pointermove', 740);
    expect(sidebarWidth()).toBe('360px');

    pointer('pointerdown', 800);
    pointer('pointermove', 740);
    expect(sidebarWidth()).toBe('420px');
    expect(handle.getAttribute('aria-valuenow')).toBe('420');
    pointer('pointermove', 400);
    expect(sidebarWidth()).toBe('600px');
    pointer('pointermove', 1000);
    expect(sidebarWidth()).toBe('240px');
    handle.releasePointerCapture(1);
    pointer('pointermove', 740);
    expect(sidebarWidth()).toBe('240px');
  });

  it('resizes the sidebar by keyboard and clamps it when the viewport shrinks', () => {
    const { key, sidebarWidth, handle, resizeViewport } = renderPage(dsm);
    expect(key('Tab')).toBe(false);
    expect(key('ArrowLeft')).toBe(true);
    expect(sidebarWidth()).toBe('380px');
    key('ArrowRight');
    expect(sidebarWidth()).toBe('360px');
    key('Home');
    expect(sidebarWidth()).toBe('240px');
    key('End');
    expect(sidebarWidth()).toBe('600px');
    resizeViewport(1050);
    expect(handle.getAttribute('aria-valuemax')).toBe('525');
    expect(sidebarWidth()).toBe('525px');
    resizeViewport(1200);
    expect(sidebarWidth()).toBe('600px');
  });

  it('collapses and expands both axes from a column header', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [{ path: 'src', kind: 'folder', files: 1, children: [
        { path: 'src/index.ts', kind: 'file', children: [], files: 1 },
      ] }],
    };
    const { matrix, click, storage, document } = renderPage(tree);
    const column = '#matrix thead button[data-folder="0"]';
    const folders = (expanded: boolean) => matrix.querySelectorAll(`button[data-folder="0"][aria-expanded="${expanded}"]`).length;

    expect(folders(true)).toBe(2);
    expect(matrix.querySelectorAll('button[data-file="src%2Findex.ts"]')).toHaveLength(2);
    click(column);
    expect(folders(false)).toBe(2);
    expect(matrix.innerHTML).not.toContain('index.ts');
    expect(storage().getItem('plumbline:folders:/example')).toBe('[["src",false]]');
    expect(document.activeElement).toBe(document.querySelector(column)); // focus stays on the re-rendered header

    click(column);
    expect(folders(true)).toBe(2);
    expect(matrix.querySelectorAll('button[data-file="src%2Findex.ts"]')).toHaveLength(2);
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
    const { matrix, click, detail, fetch } = renderPage(tree);
    expect(matrix.querySelectorAll('button[data-file="index.ts"]')).toHaveLength(2);
    expect(matrix.querySelector('[data-open-file]')).toBeNull();
    click('#matrix button[data-file="index.ts"]');
    expect(detail.textContent).toMatch(/Imports.*index\.ts:3.*Imported by.*lib\/shared\.ts:7/s);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows what each declared path is responsible for: in the layers panel, the tooltips and the details', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [
        { path: 'ui', kind: 'folder', files: 1, layer: 1, responsibility: 'Screens <and> input.', children: [
          { path: 'ui/App.tsx', kind: 'file', children: [], files: 1, layer: 1 },
        ] },
        { path: 'domain.ts', kind: 'file', children: [], files: 1, layer: 2 },
      ],
      layers: [
        { layer: 1, paths: [{ path: 'ui', responsibility: 'Screens <and> input.' }] },
        { layer: 2, paths: [{ path: 'domain.ts' }, { path: 'rules' }] },
      ],
    };
    const { $, matrix, click, detail } = renderPage(tree);
    expect($('#layers').innerHTML).toContain('Screens &lt;and&gt; input.');
    expect(matrix.querySelector('tbody th[title^="ui "]')!.getAttribute('title')).toBe('ui (1 files), layer 1: Screens <and> input.');
    expect(matrix.querySelector('thead th[title^="ui"]')!.getAttribute('title')).toBe('ui: Screens <and> input.');
    click('#matrix tbody button[data-file="ui%2FApp.tsx"]');
    expect(detail.querySelector('.responsibility')!.textContent).toBe('In ui: Screens <and> input.');
    click('#matrix tbody button[data-file="domain.ts"]');
    expect(detail.querySelector('.responsibility')).toBeNull();
  });

  describe('the layer diagram', () => {
    const v = (kind: 'layer' | 'rule' | 'cycle', severity: 'error' | 'warn', from: string, extra: object = {}) =>
      ({ kind, severity, from, to: 'x', message: `${kind} ${from}`, fix: '', avoid: [], edges: [], ...extra });
    const layered: Dsm = {
      ...dsm,
      nodes: [
        { path: 'ui', kind: 'folder', files: 1, layer: 1, children: [{ path: 'ui/App.tsx', kind: 'file', children: [], files: 1, layer: 1 }] },
        { path: 'features', kind: 'folder', files: 2, layer: 2, children: [
          { path: 'features/cart', kind: 'folder', files: 1, layer: 2, children: [{ path: 'features/cart/a.ts', kind: 'file', children: [], files: 1, layer: 2 }] },
          { path: 'features/shop', kind: 'folder', files: 1, layer: 2, children: [{ path: 'features/shop/b.ts', kind: 'file', children: [], files: 1, layer: 2 }] },
        ] },
        { path: 'domain.ts', kind: 'file', children: [], files: 1, layer: 3 },
      ],
      layers: [
        { layer: 1, paths: [{ path: 'ui', responsibility: 'Screens <and> input.' }] },
        { layer: 2, paths: [{ path: 'features/*', responsibility: 'One feature each.' }, { path: 'jobs' }] },
        { layer: 3, paths: [{ path: 'domain.ts' }] },
      ],
      violations: [
        v('rule', 'error', 'ui'), v('layer', 'warn', 'features/cart'), v('cycle', 'warn', 'domain.ts', { cycle: ['domain.ts', 'features/shop'] }),
        v('layer', 'error', 'domain.ts'),
      ],
    };
    const boxes = (row: Element) => [...row.querySelectorAll('.layer-box')].map((b) => b.querySelector('b')!.textContent);

    it('draws a row of boxes per layer, top to bottom, with each responsibility', () => {
      const { $ } = renderPage(layered);
      const rows = [...$('#layers').querySelectorAll('.layer-row')];
      expect($('#layers').querySelector('.layer-no')).toBeNull();
      expect(rows.map(boxes)).toEqual([['ui'], ['features/*', 'jobs'], ['domain.ts']]);
      expect(rows[0]!.querySelector('.responsibility')!.textContent).toBe('Screens <and> input.');
      expect(rows[1]!.classList.contains('siblings')).toBe(true);
      expect(rows[1]!.textContent).toContain('Independent of each other');
      expect(rows[0]!.classList.contains('siblings')).toBe(false);
    });

    it('marks each box with the violations of the paths it covers, globs included', () => {
      const { $ } = renderPage(layered);
      const box = (path: string) => $(`#layers .layer-box[data-layer-path="${encodeURIComponent(path)}"]`);
      const marks = (path: string) => ['err', 'warn', 'cyc'].filter((c) => box(path).classList.contains(c));
      const tags = (path: string) => [...box(path).querySelectorAll('.tag')].map((t) => `${t.classList[1]} ${t.textContent}`);
      expect(marks('ui')).toEqual(['err']);
      expect(tags('ui')).toEqual(['error 1']);
      expect(marks('features/*')).toEqual(['warn', 'cyc']); // a layer warning, and a cycle through features/shop
      expect(tags('features/*')).toEqual(['warn 2']);
      expect(marks('domain.ts')).toEqual(['err', 'cyc']); // an error and a cycle both show
      expect(tags('domain.ts')).toEqual(['error 1', 'warn 1']);
      expect(marks('jobs')).toEqual([]);
      expect(tags('jobs')).toEqual([]);
    });

    it('shows a cycle in amber, hatch and badge, when it is an error too', () => {
      const cycleError = v('cycle', 'error', 'domain.ts', { cycle: ['domain.ts', 'features/shop'] });
      const { $ } = renderPage({ ...layered, violations: [v('layer', 'error', 'domain.ts'), cycleError] });
      const box = $(`#layers .layer-box[data-layer-path="domain.ts"]`);
      expect(['err', 'warn', 'cyc'].filter((c) => box.classList.contains(c))).toEqual(['err', 'cyc']);
      expect([...box.querySelectorAll('.tag')].map((t) => `${t.classList[1]} ${t.textContent}`)).toEqual(['error 1', 'warn 1']);
      expect(box.getAttribute('title')).toBe('domain.ts; 1 error, in a cycle');
    });

    it('shows the dependencies of a path from its box, and marks the paths of a glob', () => {
      const { $, click, detail, matrix } = renderPage(layered);
      click('#layers .layer-box[data-layer-path="ui"]');
      expect(detail.textContent).toMatch(/^Dependencies\s*ui/);
      expect(matrix.querySelector('tr.sel-row th')!.textContent).toContain('ui');
      click('#layers .layer-box[data-layer-path="domain.ts"]'); // a file, like sibling adapters often are
      expect(detail.textContent).toMatch(/^Dependencies\s*domain\.ts/);
      expect(matrix.querySelector('tr.sel-row th')!.textContent).toContain('domain.ts');
      click('#showWeights'); // any re-render, such as a live update, keeps it marked
      expect(matrix.querySelector('tr.sel-row th')!.textContent).toContain('domain.ts');
      click('#layers .layer-box[data-layer-path="features%2F*"]');
      const marked = (cls: string, selector: string) => [...matrix.querySelectorAll(`${selector}.${cls}`)].length;
      const rows = () => [...matrix.querySelectorAll('tr.sel-row th')].map((th) => th.textContent!.trim());
      expect(($('#filter') as HTMLInputElement).value).toBe(''); // the search box is left alone
      expect(matrix.textContent).toContain('domain.ts'); // nothing is filtered out
      expect(rows()).toEqual(['cart', 'shop']); // the folder above is opened, and each match marked
      expect(marked('sel-col', 'thead th')).toBe(2);
      expect(detail.textContent).toMatch(/^Details\s*features\/\*\s*One feature each\.\s*Matches features\/cart, features\/shop$/);
      click('#showWeights'); // a re-render keeps the glob marked
      expect(rows()).toEqual(['cart', 'shop']);
      expect(detail.textContent).toContain('Matches features/cart');
      click('#detail button[data-file="features%2Fshop"]'); // each match opens its own dependencies
      expect(detail.textContent).toMatch(/^Dependencies\s*features\/shop/);
      expect(rows()).toEqual(['shop']);
      expect(($('#layers .layer-box[data-layer-path="jobs"]') as HTMLButtonElement).disabled).toBe(true); // no files there
    });
  });

  describe('the sidebar tabs', () => {
    const withViolation: Dsm = {
      ...dsm,
      nodes: [{ path: 'a.ts', kind: 'file', children: [], files: 1 }, { path: 'b.ts', kind: 'file', children: [], files: 1 }],
      cells: [{ from: 'a.ts', to: 'b.ts', weight: 1, violation: 'error', edges: [{ from: 'b.ts', to: 'a.ts', line: 2 }] }],
      violations: [{ kind: 'rule', severity: 'error', from: 'b.ts', to: 'a.ts', message: 'b.ts breaks a rule', fix: 'Fix it.', avoid: [],
        edges: [{ from: 'b.ts', to: 'a.ts', line: 2, specifier: './a' }] }],
      stats: { ...dsm.stats, errors: 1 },
      layers: [{ layer: 1, paths: [{ path: 'a.ts' }] }],
    };
    const tab = (page: ReturnType<typeof renderPage>, id: string) => page.$(`#tab-${id}`);
    const open = (page: ReturnType<typeof renderPage>) => ['overview', 'violations'].filter((id) => tab(page, id).getAttribute('aria-selected') === 'true');

    it('puts the layers above the details in the first tab, and the violations with their count in the second', () => {
      const page = renderPage(withViolation);
      const { $ } = page;
      expect(open(page)).toEqual(['overview']);
      expect([...$('#panel-overview').children].map((c) => c.id)).toEqual(['layers-panel', 'detail']);
      expect($('#panel-violations').contains($('#violations'))).toBe(true);
      expect($('#panel-violations').hidden).toBe(true);
      expect(tab(page, 'violations').textContent).toMatch(/Violations\s*1/);
    });

    it('switches tabs by click and by arrow keys', () => {
      const page = renderPage(withViolation);
      const { $, click, window } = page;
      click('#tab-violations');
      expect(open(page)).toEqual(['violations']);
      expect($('#panel-violations').hidden).toBe(false);
      expect($('#panel-overview').hidden).toBe(true);
      tab(page, 'violations').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }) as unknown as Event);
      expect(open(page)).toEqual(['overview']);
      expect(page.document.activeElement).toBe(tab(page, 'overview'));
    });

    it('opens the details for a violation, and scrolls them into view', () => {
      const page = renderPage(withViolation);
      const { click, detail } = page;
      const scrolled = vi.fn();
      detail.scrollIntoView = scrolled;
      click('#tab-violations');
      click('#violations button[data-violation="0"]');
      expect(open(page)).toEqual(['overview']);
      expect(detail.textContent).toContain('b.ts breaks a rule');
      expect(scrolled).toHaveBeenCalledWith({ block: 'nearest' });
    });

    it('lists errors above warnings, each opening its own details', () => {
      const warning = { ...withViolation.violations[0]!, severity: 'warn' as const, message: 'a warning first' };
      const page = renderPage({ ...withViolation, violations: [warning, ...withViolation.violations] });
      const { $, click, detail } = page;
      const items = [...$('#violations').querySelectorAll('button')];
      expect(items.map((b) => b.textContent)).toEqual(['errorb.ts breaks a rule', 'warna warning first']);
      click('#tab-violations');
      items[1]!.click();
      expect(detail.textContent).toContain('a warning first');
      click(page.cell(1, 0));
      const text = detail.textContent ?? '';
      expect(text.indexOf('b.ts breaks a rule')).toBeGreaterThan(-1);
      expect(text.indexOf('b.ts breaks a rule')).toBeLessThan(text.indexOf('a warning first'));
    });

    it('lists cycles below the other errors, in the list and in the details', () => {
      const cycle = { ...withViolation.violations[0]!, kind: 'cycle' as const, message: 'a cycle first', cycle: ['a.ts', 'b.ts'] };
      const cells = [{ ...withViolation.cells[0]!, from: 'b.ts', to: 'a.ts', cyclic: true, loop: ['b.ts', 'a.ts', 'b.ts'] }];
      const page = renderPage({ ...withViolation, cells, violations: [cycle, ...withViolation.violations] });
      const { $, click, detail } = page;
      expect([...$('#violations').querySelectorAll('button')].map((b) => b.textContent)).toEqual(['errorb.ts breaks a rule', 'errora cycle first']);
      click(page.cell(1, 0));
      const text = detail.textContent ?? '';
      const at = (part: string) => { expect(text).toContain(part); return text.indexOf(part); };
      expect(at('b.ts breaks a rule')).toBeLessThan(at('a cycle first'));
      expect(at('b.ts breaks a rule')).toBeLessThan(at('is in the loop'));
    });

    it('opens the details for what the matrix shows, but not for a live update', () => {
      const page = renderPage(withViolation, true);
      const { click, detail, send } = page;
      click('#tab-violations');
      click(page.cell(0, 1));
      expect(open(page)).toEqual(['overview']);
      expect(detail.textContent).toContain('a.ts');
      click('#tab-violations');
      send('dsm', withViolation);
      expect(open(page)).toEqual(['violations']);
    });
  });

  it('leaves out the layers panel when the architecture declares none', () => {
    expect(renderPage(dsm).$('#layers-panel').hidden).toBe(true);
  });

  it('opens the editor only from the pencil button in the live matrix', () => {
    const { matrix, detail, click, fetch } = renderPage(dsm, true);
    const path = encodeURIComponent(dsm.nodes[0].path);
    expect(matrix.querySelector(`[data-file="${path}"]`)).not.toBeNull();
    click(`#matrix button[data-file="${path}"]`);
    expect(detail.textContent).toContain('No imports.');
    expect(fetch).not.toHaveBeenCalled();
    const details = detail.innerHTML;
    click(`#matrix button[data-open-file="${path}"]`);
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
    const { click, cell, detail } = renderPage(tree);
    click(cell(0, 1));
    const buttons = [...detail.querySelectorAll('button')].map((b) => b.textContent);
    expect(detail.textContent).toContain('1 import');
    expect(buttons).toContain('index.ts:8');
    expect(buttons.filter((b) => b === targetPath)).toHaveLength(1);
    expect(buttons.includes('index.ts')).toBe(summary);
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
    const { $, click, cell, detail } = renderPage(tree);

    expect($(cell(1, 3)).getAttribute('aria-label')).toMatch(/^app\/index\.ts → lib\/shared\.ts/);
    click(cell(1, 3));
    expect(detail.textContent).toContain('app/index.ts:8');
    expect(detail.textContent).toContain('lib/shared.ts');
    expect(detail.textContent).not.toContain('lib/other.ts');

    click(cell(2, 1));
    expect(detail.textContent).toContain('No imports.');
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
    const { window, matrix, click, cell, filter, has, column } = renderPage(tree);
    const expectPair = (row: number, col: number) => {
      expect(has(`tr[data-row="${row}"]`, 'sel-row')).toBe(true);
      expect(column(col, 'sel-col')).toBe(true);
      expect(has(`tr[data-row="${row}"] td[data-col="${col}"]`, 'sel')).toBe(true);
    };

    click(cell(0, 2));
    expectPair(2, 0);
    matrix.dispatchEvent(new window.Event('mouseleave') as unknown as Event);
    expectPair(2, 0);
    click('#matrix tbody button[data-folder="0"]');
    expectPair(1, 0);
    expect(matrix.querySelectorAll('.sel-row')).toHaveLength(1);

    filter('lib');
    expect(matrix.querySelectorAll('.sel-col')).toHaveLength(0);
    filter('');
    expectPair(1, 0);

    click(cell(1, 0));
    expectPair(0, 1);
    expect(matrix.querySelectorAll('.sel-row')).toHaveLength(1);
    expect(column(0, 'sel-col')).toBe(false);
    click('#matrix button[data-file="lib.ts"]');
    expect(matrix.querySelectorAll('.sel,.sel-row,.sel-col')).toHaveLength(0);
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
    const { click, cell, filter, has, column, detail } = renderPage(tree);
    const collapse = () => click('#matrix tbody button[data-folder="0"]');

    click(cell(1, 3));
    expect(detail.textContent).not.toContain('app/helper.ts');
    collapse();
    expect(column(0, 'sel-col')).toBe(true);
    expect(has('tr[data-row="1"] td[data-col="0"]', 'sel')).toBe(true);
    expect(detail.innerHTML).toContain('<b>app</b>');
    expect(detail.textContent).toContain('app/helper.ts:12');

    collapse(); // expands again
    expect(has('tr[data-row="3"] td[data-col="0"]', 'sel')).toBe(true);
    click(cell(1, 3));
    filter('helper');
    expect(column(0, 'sel-col')).toBe(true);
    expect(detail.innerHTML).toContain('<b>app</b>');
    filter('');
    expect(has('tr[data-row="3"] td[data-col="0"]', 'sel')).toBe(true);

    click('#matrix button[data-file="app%2Findex.ts"]');
    collapse();
    expect(detail.innerHTML).toContain('<b>app</b>');
    expect(detail.textContent).toContain('app/helper.ts:12');
    expect(column(0, 'sel-col')).toBe(true);
    expect(has('tr[data-row="0"]', 'sel-row')).toBe(true);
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
    const { click, cell, has, detail } = renderPage(tree);

    click(cell(2, 3));
    click('#matrix tbody button[data-folder="1"]');
    expect(has('tr[data-row="1"] td[data-col="1"]', 'sel')).toBe(true);
    expect(detail.innerHTML).toContain('<b>app/src</b> → <b>app/src</b>');
    expect(detail.textContent).toContain('app/src/index.ts:8');

    click('#matrix tbody button[data-folder="0"]');
    expect(has('tr[data-row="0"] td[data-col="0"]', 'sel')).toBe(true);
    expect(detail.innerHTML).toContain('<b>app</b> → <b>app</b>');
  });

  describe('cells between paths that are not siblings', () => {
    // src/jobs imports src/domain/rota (an error, and in a cycle with domain → jobs); wards imports rota inside domain.
    const toRota = { from: 'src/jobs/plan.ts', to: 'src/domain/rota/shift.ts', line: 1, specifier: '../domain/rota/shift' };
    const back = { from: 'src/domain/wards/ward.ts', to: 'src/jobs/plan.ts', line: 3, specifier: '../../jobs/plan' };
    const inside = { from: 'src/domain/wards/ward.ts', to: 'src/domain/rota/shift.ts', line: 2, specifier: '../rota/shift' };
    const file = (path: string) => ({ path, kind: 'file' as const, children: [], files: 1 });
    const folder = (path: string, children: DsmNode[]) => ({ path, kind: 'folder' as const, files: children.length, children });
    const tree: Dsm = {
      ...dsm,
      nodes: [folder('src', [
        folder('src/jobs', [file('src/jobs/plan.ts')]),
        folder('src/domain', [folder('src/domain/rota', [file('src/domain/rota/shift.ts')]), folder('src/domain/wards', [file('src/domain/wards/ward.ts')])]),
      ])],
      cells: [
        { from: 'src/jobs', to: 'src/domain', weight: 1, violation: 'error', cyclic: true, edges: [toRota] },
        { from: 'src/domain', to: 'src/jobs', weight: 1, cyclic: true, edges: [back] },
        { from: 'src/domain/wards', to: 'src/domain/rota', weight: 1, edges: [inside] },
      ],
      violations: [{ kind: 'layer', severity: 'error', from: 'src/jobs', to: 'src/domain', message: 'jobs may not use the domain', fix: 'Fix it.',
        avoid: [], edges: [toRota] }],
    };
    // Rows and columns once src/domain is open: src, jobs, domain, rota, wards.
    const open = () => {
      const page = renderPage(tree);
      page.click('#matrix tbody button[data-folder="2"]');
      return page;
    };
    const td = (page: ReturnType<typeof renderPage>, col: number, row: number) => page.$(`#matrix tr[data-row="${row}"] td[data-col="${col}"]`);
    const marks = (page: ReturnType<typeof renderPage>, col: number, row: number) =>
      ['dep', 'err', 'warn', 'cyc'].filter((c) => td(page, col, row).classList.contains(c));

    it('counts the imports between any two paths in view, with their errors and cycles', () => {
      const page = open();
      expect(page.$(page.cell(1, 3)).textContent).toBe('1'); // jobs → rota
      expect(marks(page, 1, 3)).toEqual(['dep', 'err', 'cyc']);
      expect(page.$(page.cell(1, 4)).textContent).toBe(''); // jobs → wards: none
      expect(marks(page, 1, 4)).toEqual([]);
      expect(page.$(page.cell(4, 1)).textContent).toBe('1'); // wards → jobs, in the cycle but no error
      expect(marks(page, 4, 1)).toEqual(['dep', 'cyc']);
      expect(marks(page, 4, 3)).toEqual(['dep']); // wards → rota: a sibling cell, as the core gives it
      expect(page.$(page.cell(1, 2)).textContent).toBe('1'); // the open folder keeps its totals
      expect(page.$(page.cell(2, 3)).textContent).toBe(''); // domain contains rota: no cell
      expect(page.$(page.cell(1, 3)).getAttribute('title')).toBe('src/jobs → src/domain/rota: 1 imports, in a dependency cycle');
    });

    it('shows the imports, violations and cycle of such a cell in the details', () => {
      const page = open();
      page.click(page.cell(1, 3));
      const text = page.detail.textContent ?? '';
      expect(text).toContain('1 import');
      expect(text).toContain('jobs may not use the domain');
      expect(text).toContain('Some of these imports are in a dependency cycle');
      expect(text).toContain('src/jobs/plan.ts:1');
    });

    it('asks the host for the uses of such cells too', () => {
      const page = renderPage(tree, false, { host: 'vscode' });
      page.click('#matrix tbody button[data-folder="2"]');
      const select = page.$('#weightKind') as HTMLSelectElement;
      select.value = 'uses';
      select.dispatchEvent(new page.window.Event('change') as unknown as Event);
      const asked = (page.vscode.posted.filter((m) => (m as { type: string }).type === 'uses') as { cells: [string, string][] }[]).at(-1)!.cells;
      expect(asked).toContainEqual(['src/jobs', 'src/domain/rota']);
      page.post({ event: 'uses', data: [['src/jobs', 'src/domain/rota', 5]] });
      expect(page.$(page.cell(1, 3)).textContent).toBe('5');
    });
  });

  it('highlights the cell behind a violation picked in the sidebar, at the visible folder level', () => {
    const edge = { from: 'domain/order.ts', to: 'web/json.ts', line: 2, specifier: '../web/json' };
    const message = 'domain (layer 2) depends on web (layer 1)';
    const tree: Dsm = {
      ...dsm,
      nodes: [
        { path: 'domain', kind: 'folder', files: 1, children: [{ path: 'domain/order.ts', kind: 'file', children: [], files: 1 }] },
        { path: 'web', kind: 'folder', files: 1, children: [{ path: 'web/json.ts', kind: 'file', children: [], files: 1 }] },
      ],
      cells: [{ from: 'domain', to: 'web', weight: 1, violation: 'error', edges: [edge] }],
      violations: [{ kind: 'layer', severity: 'error', from: 'domain', to: 'web', message, fix: 'move it into domain', avoid: [], edges: [edge] }],
    };
    const { click, has, column, detail } = renderPage(tree);
    const expectPair = (row: number, col: number) => {
      expect(has(`tr[data-row="${row}"]`, 'sel-row')).toBe(true);
      expect(column(col, 'sel-col')).toBe(true);
      expect(has(`tr[data-row="${row}"] td[data-col="${col}"]`, 'sel')).toBe(true);
    };

    click('#violations button[data-violation="0"]');
    expectPair(2, 0);
    expect(detail.textContent).toContain(message);

    click('#matrix tbody button[data-folder="0"]'); // collapse domain: web moves up a row
    expectPair(1, 0);
    expect(detail.textContent).toContain(message);
  });

  it('tells which import of a cycle to remove, and why the others may stay', () => {
    const ab = { from: 'app/a.ts', to: 'app/b.ts', line: 1 };
    const bc = { from: 'app/b.ts', to: 'app/c.ts', line: 2 };
    const ca = { from: 'app/c.ts', to: 'app/a.ts', line: 3 };
    const tree: Dsm = {
      ...dsm,
      nodes: [{ path: 'app', kind: 'folder', files: 3, children: ['a', 'b', 'c'].map((name) => (
        { path: `app/${name}.ts`, kind: 'file' as const, children: [], files: 1 }
      )) }],
      cells: [
        { from: 'app/a.ts', to: 'app/b.ts', weight: 1, cyclic: true, loop: ['app/a.ts', 'app/b.ts', 'app/c.ts', 'app/a.ts'], edges: [ab] },
        { from: 'app/b.ts', to: 'app/c.ts', weight: 1, cyclic: true, loop: ['app/b.ts', 'app/c.ts', 'app/a.ts', 'app/b.ts'], edges: [bc] },
        { from: 'app/c.ts', to: 'app/a.ts', weight: 1, cyclic: true, breaksCycle: true, loop: ['app/c.ts', 'app/a.ts', 'app/b.ts', 'app/c.ts'], edges: [ca] },
      ],
    };
    const { click, cell, detail, has } = renderPage(tree);

    click(cell(2, 3)); // b.ts -> c.ts
    expect(detail.textContent).toContain('This import is in the loop b.ts → c.ts → a.ts → b.ts.');
    expect(detail.textContent).toContain('It can stay: remove c.ts → a.ts to break the cycle.');
    expect(detail.textContent).not.toContain('same dependency cycle');

    click('#detail button[data-from]');
    expect(has('tr[data-row="1"] td[data-col="3"]', 'sel')).toBe(true);
    expect(detail.textContent).toContain('This import closes the loop c.ts → a.ts → b.ts → c.ts. Remove it to break the cycle');
  });

  it('highlights every cell of a cycle violation, or the folder that hides them', () => {
    const ab = { from: 'app/a.ts', to: 'app/b.ts', line: 1, specifier: './b' };
    const ba = { from: 'app/b.ts', to: 'app/a.ts', line: 3, specifier: './a' };
    const tree: Dsm = {
      ...dsm,
      nodes: [{ path: 'app', kind: 'folder', files: 2, children: [
        { path: 'app/a.ts', kind: 'file', children: [], files: 1 },
        { path: 'app/b.ts', kind: 'file', children: [], files: 1 },
      ] }],
      cells: [
        { from: 'app/a.ts', to: 'app/b.ts', weight: 1, violation: 'warn', cyclic: true, edges: [ab] },
        { from: 'app/b.ts', to: 'app/a.ts', weight: 1, violation: 'warn', cyclic: true, edges: [ba] },
      ],
      violations: [{
        kind: 'cycle', severity: 'warn', from: 'app/a.ts', to: 'app/a.ts', cycle: ['app/a.ts', 'app/b.ts'],
        message: 'dependency cycle between app/a.ts, app/b.ts', fix: 'remove app/b.ts → app/a.ts', avoid: [], edges: [ab, ba],
      }],
    };
    const { matrix, click, has } = renderPage(tree);

    click('#violations button[data-violation="0"]');
    expect(has('tr[data-row="2"] td[data-col="1"]', 'sel')).toBe(true);
    expect(has('tr[data-row="1"] td[data-col="2"]', 'sel')).toBe(true);
    expect(matrix.querySelectorAll('.sel')).toHaveLength(2);
    expect(matrix.querySelectorAll('.sel-row')).toHaveLength(0);

    click('#matrix tbody button[data-folder="0"]'); // collapse app: both cells fold into its diagonal
    expect(has('tr[data-row="0"] td[data-col="0"]', 'sel')).toBe(true);
    expect(has('tr[data-row="0"]', 'sel-row')).toBe(true);
  });
});
