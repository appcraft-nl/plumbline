import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Dsm, DsmNode } from '@plumbline/core';
import { renderHtml } from '../src/index.js';
import { dsm, pageFile, renderPage, scripts } from './page.js';

describe('renderHtml', () => {
  it('writes one self-contained page: styles, data and the page script inlined', () => {
    const html = renderHtml(dsm, { title: 'A & $& B' });
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<title>A &#38; $&#38; B</title>'); // escaped, and `$&` is not a replacement pattern
    expect(html).toContain(`<style>\n${pageFile('styles.css')}`);
    expect(html).toContain('ui\\u003c/script>'); // data can't close the script element
    expect(scripts(html)).toContain(pageFile('cells.js'));
    expect(scripts(html)).toContain(pageFile('details.js'));
    expect(scripts(html)).toContain(pageFile('client.js'));
    expect(scripts(html)).not.toContain(pageFile('live.js'));
    expect(html).not.toMatch(/<link|<script src/); // nothing to fetch
  });

  it.each(['static', 'live', 'vscode'] as const)('inlines the built matcher before page consumers (%s)', host => {
    const html = renderHtml(dsm, { host, nonce: host === 'vscode' ? 'abc+/=' : undefined });
    const asset = readFileSync(new URL('../dist/path-match.iife.js', import.meta.url), 'utf8');
    const inlined = scripts(html);
    expect(inlined).toContain(asset);
    expect(inlined.indexOf(asset)).toBeLessThan(inlined.indexOf(pageFile('details.js')));
    expect(inlined.indexOf(asset)).toBeLessThan(inlined.indexOf(pageFile('client.js')));
    expect(html).toContain(asset.replace(/<(?=\/script|!--)/gi, '\\u003c'));
    expect(html).not.toMatch(/<script[^>]*src=/);
    const page = renderPage(dsm, false, { host });
    const matcher = (page.window as unknown as { pathMatch: typeof import('@plumbline/core/glob') }).pathMatch;
    expect(matcher.containsPath('.', 'src/a')).toBe(true);
    expect(page.fetch).not.toHaveBeenCalled();
  });

  it('escapes script terminators in the built matcher before inlining', async () => {
    vi.resetModules();
    vi.doMock('node:fs', () => ({
      readFileSync: (path: URL, encoding: BufferEncoding) => path.pathname.endsWith('/path-match.iife.js')
        ? 'window.pathMatch = {}; /* </script><!-- */' : readFileSync(path, encoding),
    }));
    try {
      const renderer = await import('../src/index.js');
      const html = renderer.renderHtml(dsm, { host: 'vscode', nonce: 'abc+/=' });
      expect(html).toContain('window.pathMatch = {}; /* \\u003c/script>\\u003c!-- */');
      expect(html).not.toContain('/* </script><!-- */');
    } finally {
      vi.doUnmock('node:fs');
      vi.resetModules();
    }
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
    expect(tags).toHaveLength(7); // styles, data, vscode.js, matcher, cells.js, details.js, client.js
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

  describe('the diagonal', () => {
    const file = (path: string): DsmNode => ({ path, kind: 'file', children: [], files: 1 });
    const data: Dsm = {
      ...dsm,
      nodes: [{ path: 'src', kind: 'folder', files: 3, children: [file('src/a.ts'), file('src/b.ts'), file('src/c.ts')] }, file('main.ts')],
      cells: [
        { from: 'src/a.ts', to: 'src/b.ts', weight: 1, edges: [{ from: 'src/a.ts', to: 'src/b.ts', line: 1, specifier: './lib' }] },
        // the same statement, resolved to a second file
        { from: 'src/a.ts', to: 'src/c.ts', weight: 1, edges: [{ from: 'src/a.ts', to: 'src/c.ts', line: 1, specifier: './lib' }] },
        { from: 'src/b.ts', to: 'src/c.ts', weight: 1, edges: [{ from: 'src/b.ts', to: 'src/c.ts', line: 2, specifier: './c' }] },
        { from: 'main.ts', to: 'src', weight: 1, edges: [{ from: 'main.ts', to: 'src/a.ts', line: 1, specifier: './src/a' }] },
      ],
    };
    const self = (index: number) => `#matrix tr[data-row="${index}"] td[data-col="${index}"] button[data-self]`;

    it('selects a folder without collapsing it, and counts the import statements inside it', () => {
      const { $, click, detail, matrix, has, column } = renderPage(data);
      const rows = matrix.querySelectorAll('tbody tr').length;
      expect($(self(0)).getAttribute('aria-label')).toBe('src: show dependencies');
      expect($(self(0)).textContent).toBe('');
      click('#tab-violations');
      click(self(0));
      expect($('#tab-overview').getAttribute('aria-selected')).toBe('true');
      expect(matrix.querySelectorAll('tbody tr')).toHaveLength(rows);
      expect(detail.textContent).toMatch(/^Dependencies\s*src2 imports inside this folder\.Imports.*Imported by.*main\.ts:1/s);
      expect(has('tr[data-row="0"] td[data-col="0"]', 'sel')).toBe(true);
      expect(has('tr[data-row="0"]', 'sel-row')).toBe(true);
      expect(column(0, 'sel-col')).toBe(true);
    });

    it('selects a file and keeps it marked, with no count of imports inside', () => {
      const { click, detail, has } = renderPage(data);
      click(self(1));
      click('#showWeights'); // a re-render
      expect(detail.textContent).toMatch(/^Dependencies\s*src\/a\.ts/);
      expect(detail.textContent).not.toContain('inside');
      expect(has('tr[data-row="1"] td[data-col="1"]', 'sel')).toBe(true);
    });
  });

  it('shows what each declared path is responsible for: in the layers panel, the tooltips and the details', () => {
    const tree: Dsm = {
      ...dsm,
      nodes: [
        { path: 'ui', kind: 'folder', files: 1, layer: 1, responsibility: 'Screens <and> input.', children: [
          { path: 'ui/App.tsx', kind: 'file', children: [], files: 1, layer: 1 },
        ] },
        { path: 'domain.ts', kind: 'file', children: [], files: 1, layer: 2, responsibility: 'Business rules.' },
        { path: 'other.ts', kind: 'file', children: [], files: 1 },
      ],
      layers: [
        { layer: 1, paths: [{ path: 'ui', responsibility: 'Screens <and> input.' }] },
        { layer: 2, paths: [{ path: 'domain.ts', responsibility: 'Business rules.' }, { path: 'rules', responsibility: 'Policies.' }] },
      ],
    };
    const { $, matrix, click, detail } = renderPage(tree);
    expect($('#layers').innerHTML).toContain('Screens &lt;and&gt; input.');
    expect(matrix.querySelector('tbody th[title^="ui "]')!.getAttribute('title')).toBe('ui (1 files), layer 1: Screens <and> input.');
    expect(matrix.querySelector('thead th[title^="ui"]')!.getAttribute('title')).toBe('ui: Screens <and> input.');
    click('#matrix tbody button[data-file="ui%2FApp.tsx"]');
    expect(detail.querySelector('.responsibility')!.textContent).toBe('In ui: Screens <and> input.');
    click('#matrix tbody button[data-file="other.ts"]'); // outside the layers
    expect(detail.querySelector('.responsibility')).toBeNull();
  });


  describe('the sidebar tabs', () => {
    const withViolation: Dsm = {
      ...dsm,
      nodes: [{ path: 'a.ts', kind: 'file', children: [], files: 1 }, { path: 'b.ts', kind: 'file', children: [], files: 1 }],
      cells: [{ from: 'a.ts', to: 'b.ts', weight: 1, violation: 'error', edges: [{ from: 'b.ts', to: 'a.ts', line: 2 }] }],
      violations: [{ kind: 'rule', severity: 'error', from: 'b.ts', to: 'a.ts', message: 'b.ts breaks a rule', fix: 'Fix it.', avoid: [],
        edges: [{ from: 'b.ts', to: 'a.ts', line: 2, specifier: './a' }] }],
      stats: { ...dsm.stats, errors: 1 },
      layers: [{ layer: 1, paths: [{ path: 'a.ts', responsibility: 'Everything.' }] }],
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

  it('unfolds the folders around a file picked in the details, and marks it', () => {
    const file = (path: string): DsmNode => ({ path, kind: 'file', children: [], files: 1 });
    const { click, filter, matrix, detail, $ } = renderPage({
      ...dsm,
      nodes: [
        { path: 'app', kind: 'folder', files: 2, children: [
          { path: 'app/src', kind: 'folder', files: 1, children: [file('app/src/index.ts')] }, file('app/main.ts'),
        ] },
        file('lib.ts'),
      ],
      cells: [{ from: 'app', to: 'lib.ts', weight: 1, edges: [{ from: 'app/src/index.ts', to: 'lib.ts', line: 8 }] }],
    });
    const marked = () => matrix.querySelector('tr.sel-row th button')?.getAttribute('data-file');
    const input = $('#filter') as HTMLInputElement;
    click('#matrix tbody button[data-folder="0"]'); // collapse app
    click('#matrix tbody button[data-file="lib.ts"]');
    expect(matrix.querySelector('[data-file="app%2Fsrc%2Findex.ts"]')).toBeNull();
    click('#detail button[data-file="app%2Fsrc%2Findex.ts"]');
    expect(marked()).toBe('app%2Fsrc%2Findex.ts');
    expect(detail.innerHTML).toContain('<b>app/src/index.ts</b>');

    filter('app'); // hides lib.ts, so picking it clears the filter
    click('#detail button[data-file="lib.ts"]');
    expect(input.value).toBe('');
    expect(marked()).toBe('lib.ts');

    filter('s'); // index.ts is still in view: the filter stays
    click('#matrix tbody button[data-file="app%2Fsrc%2Findex.ts"]');
    click('#detail button[data-file="app%2Fsrc%2Findex.ts"]');
    expect(input.value).toBe('s');
    expect(marked()).toBe('app%2Fsrc%2Findex.ts');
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

    it('keeps errors and the original selection for a forwarded dependency', () => {
      const forwarded = { ...tree, violations: [{ ...tree.violations[0]!, edges: [
        { ...toRota, to: 'src/domain/wards/ward.ts', via: [toRota.to] },
      ] }] };
      const page = renderPage(forwarded);
      page.click('#matrix tbody button[data-folder="2"]');
      expect(marks(page, 1, 3)).toContain('err');
      page.click(page.cell(1, 3));
      expect(page.detail.textContent).toContain('jobs may not use the domain');
      page.click('#violations button[data-violation="0"]');
      expect(td(page, 1, 2).classList.contains('sel')).toBe(true);
    });

    it('counts one import statement resolving to several files of a derived cell', () => {
      const second = { ...toRota, to: 'src/domain/rota/other.ts' };
      const multiple = structuredClone(tree);
      const rota = multiple.nodes[0]!.children[1]!.children[0]!;
      rota.children.push(file(second.to));
      rota.files++;
      multiple.cells[0]!.edges.push(second);
      const page = renderPage(multiple);
      page.click('#matrix tbody button[data-folder="2"]');
      expect(page.$(page.cell(1, 3)).textContent).toBe('1');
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
