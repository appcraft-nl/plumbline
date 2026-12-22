import { describe, expect, it } from 'vitest';
import type { Dsm, DsmNode } from '@plumbline/core';
import { dsm, renderPage } from './page.js';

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
      { layer: 2, paths: [{ path: 'features', responsibility: 'The features.' }, { path: 'jobs', responsibility: 'Scheduled work.' }] },
      { layer: 3, paths: [{ path: 'domain.ts', responsibility: 'Business rules.' }] },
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
    expect(rows.map(boxes)).toEqual([['ui'], ['features', 'jobs'], ['domain.ts']]);
    expect(rows[0]!.querySelector('.responsibility')!.textContent).toBe('Screens <and> input.');
    expect(rows[1]!.classList.contains('siblings')).toBe(true);
    expect(rows[1]!.textContent).toContain('Independent of each other');
    expect(rows[0]!.classList.contains('siblings')).toBe(false);
  });

  it('marks each box with the violations of the paths it covers', () => {
    const { $ } = renderPage(layered);
    const box = (path: string) => $(`#layers .layer-box[data-layer-path="${encodeURIComponent(path)}"]`);
    const marks = (path: string) => ['err', 'warn', 'cyc'].filter((c) => box(path).classList.contains(c));
    const tags = (path: string) => [...box(path).querySelectorAll('.tag')].map((t) => `${t.classList[1]} ${t.textContent}`);
    expect(marks('ui')).toEqual(['err']);
    expect(tags('ui')).toEqual(['error 1']);
    expect(marks('features')).toEqual(['warn', 'cyc']); // a layer warning, and a cycle through features/shop
    expect(tags('features')).toEqual(['warn 2']);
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
    expect(box.getAttribute('title')).toBe('domain.ts: Business rules.; 1 error, in a cycle');
  });

  it('shows the dependencies of a path from its box', () => {
    const { $, click, detail, matrix } = renderPage(layered);
    click('#layers .layer-box[data-layer-path="ui"]');
    expect(detail.textContent).toMatch(/^Dependencies\s*ui/);
    expect(matrix.querySelector('tr.sel-row th')!.textContent).toContain('ui');
    click('#layers .layer-box[data-layer-path="domain.ts"]'); // a file, like sibling adapters often are
    expect(detail.textContent).toMatch(/^Dependencies\s*domain\.ts/);
    expect(matrix.querySelector('tr.sel-row th')!.textContent).toContain('domain.ts');
    click('#showWeights'); // any re-render, such as a live update, keeps it marked
    expect(matrix.querySelector('tr.sel-row th')!.textContent).toContain('domain.ts');
    expect(($('#layers .layer-box[data-layer-path="jobs"]') as HTMLButtonElement).disabled).toBe(true); // no files there
  });

  it('draws groups side by side, each a stack of its own layers under its name', () => {
    const page = renderPage({ ...layered, layers: layered.layers.map((l, i) => (i < 2 ? { ...l, group: 'App' } : { ...l, layer: 1, group: '<Tools>' })) });
    const groups = [...page.$('#layers').querySelectorAll('.layer-group')];
    expect(page.$('#layers').classList.contains('grouped')).toBe(true);
    expect(groups.map((g) => g.querySelector('h3')!.textContent)).toEqual(['App', '<Tools>']);
    expect(groups.map((g) => [...g.querySelectorAll('.layer-row')].map(boxes))).toEqual([[['ui'], ['features', 'jobs']], [['domain.ts']]]);
    expect(renderPage(layered).$('#layers').querySelector('.layer-group')).toBeNull();
  });

  it('outlines an import against the order, but not one between groups, where no order applies', () => {
    const edge = (from: string, to: string) => ({ from, to, line: 1 });
    const node = (name: string, group?: string): DsmNode => ({ path: name, kind: 'folder', files: 1, ...(group ? { group } : {}),
      children: [{ path: `${name}/a.ts`, kind: 'file', children: [], files: 1, ...(group ? { group } : {}) }] });
    const up = (groups: [string?, string?]) => {
      const { matrix } = renderPage({ ...dsm, nodes: [node('src', groups[0]), node('legacy', groups[1])],
        cells: [{ from: 'legacy', to: 'src', weight: 1, edges: [edge('legacy/a.ts', 'src/a.ts')] }] });
      return matrix.querySelectorAll('td.up').length > 0;
    };
    expect(up([])).toBe(true);
    expect(up(['App', 'App'])).toBe(true);
    expect(up(['App', undefined])).toBe(true);
    expect(up(['App', 'Tools'])).toBe(false);
  });

  const file = (path: string): DsmNode => ({ path, kind: 'file', children: [], files: 1 });
  const folder = (path: string, children: DsmNode[]): DsmNode => ({ path, kind: 'folder', children, files: children.length });
  const selectionTree = (path: string): Dsm => ({
    ...dsm,
    nodes: [
      folder('a', [file('a/child.ts')]),
      folder('deep', [folder('deep/a', [file('deep/a/child.ts')])]),
      folder('ab', [file('ab/child.ts')]),
      folder('literal[1]', [file('literal[1]/child.ts')]),
      folder('literal{2}', [file('literal{2}/child.ts')]),
    ],
    layers: [{ layer: 1, paths: [{ path, responsibility: 'Anything.' }] }],
    violations: [
      v('rule', 'error', 'a/child.ts'),
      v('cycle', 'warn', 'ab', { cycle: ['ab', 'deep/a'] }),
      v('layer', 'error', 'literal[1]/child.ts'),
      v('layer', 'error', 'literal{2}/child.ts'),
    ],
  });
  const boxSelector = (pattern: string) => `#layers .layer-box[data-layer-path="${encodeURIComponent(pattern)}"]`;
  const selectedPaths = (page: ReturnType<typeof renderPage>) => [...page.matrix.querySelectorAll('tr.sel-row th button[data-folder], tr.sel-row th button[data-file]')]
    .map(button => button.textContent!.trim());

  it.each(['literal[1]', 'literal{2}'])('selects literal path %s with descendant violations', (pattern) => {
    const page = renderPage(selectionTree(pattern));
    expect(page.$(boxSelector(pattern)).querySelector('.tag.error')?.textContent).toBe('1');
    page.click(boxSelector(pattern));
    expect(page.detail.textContent).toMatch(/^Dependencies/);
    expect(selectedPaths(page)).toEqual([pattern]);
    expect(page.matrix.querySelectorAll('thead th.sel-col')).toHaveLength(1);
  });

  it('counts project-root coverage across all paths', () => {
    const tree = selectionTree('.');
    const page = renderPage(tree);
    expect(page.$(boxSelector('.')).querySelector('.tag.error')?.textContent).toBe('3');
    expect(page.$(boxSelector('.')).querySelector('.tag.warn')?.textContent).toBe('1');
  });
});
