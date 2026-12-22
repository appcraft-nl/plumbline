import { describe, expect, it } from 'vitest';
import { covers, matchGlob, type Dsm, type DsmNode } from '@plumbline/core';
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
    expect(detail.textContent).toMatch(/^Details\s*features\/\*\s*One feature each\.\s*Matches features\/cart, features\/shop\s*Violations\s*warnlayer features\/cart\s*warncycle domain\.ts\s*Imports\s*No imports\.\s*Imported by\s*No files import these paths\.$/);
    click('#showWeights'); // a re-render keeps the glob marked
    expect(rows()).toEqual(['cart', 'shop']);
    expect(detail.textContent).toContain('Matches features/cart');
    click('#detail button[data-file="features%2Fshop"]'); // each match opens its own dependencies
    expect(detail.textContent).toMatch(/^Dependencies\s*features\/shop/);
    expect(rows()).toEqual(['shop']);
    expect(($('#layers .layer-box[data-layer-path="jobs"]') as HTMLButtonElement).disabled).toBe(true); // no files there
  });

  it('lists the imports of all a glob matches: out, in, and between the matches', () => {
    const edge = (from: string, to: string, line: number) => ({ from, to, line });
    const { click, detail } = renderPage({
      ...layered,
      cells: [
        { from: 'features', to: 'domain.ts', weight: 1, edges: [edge('features/cart/a.ts', 'domain.ts', 2)] },
        { from: 'ui', to: 'features', weight: 1, edges: [edge('ui/App.tsx', 'features/shop/b.ts', 4)] },
        { from: 'features/cart', to: 'features/shop', weight: 1, edges: [edge('features/cart/a.ts', 'features/shop/b.ts', 9)] },
      ],
    });
    click('#layers .layer-box[data-layer-path="features%2F*"]');
    const text = detail.textContent!;
    expect(text).toContain('Matches features/cart, features/shop');
    expect(text).toMatch(/Imports\s*features\/cart\/a\.ts:2\s*→\s*domain\.ts\s*Imported by\s*ui\/App\.tsx:4\s*→\s*features\/shop\/b\.ts\s*Between matches\s*features\/cart\/a\.ts:9/);
  });

  it('lists the errors and cycles of a glob, as its box counts them, each opening its own details', () => {
    const { click, detail } = renderPage(layered);
    click('#layers .layer-box[data-layer-path="features%2F*"]');
    const listed = [...detail.querySelectorAll('button[data-violation]')].map((b) => b.textContent);
    expect(listed).toEqual(['warnlayer features/cart', 'warncycle domain.ts']); // the cycle runs through features/shop
    expect(detail.textContent).toMatch(/Matches features\/cart, features\/shop\s*Violations\s*warnlayer features\/cart\s*warncycle domain\.ts\s*Imports/);
    click('#detail button[data-violation]');
    expect(detail.textContent).toMatch(/^Details\s*warnlayer features\/cart/);
  });

  const file = (path: string): DsmNode => ({ path, kind: 'file', children: [], files: 1 });
  const folder = (path: string, children: DsmNode[]): DsmNode => ({ path, kind: 'folder', children, files: children.length });
  const selectionTree = (pattern: string): Dsm => ({
    ...dsm,
    nodes: [
      folder('a', [file('a/child.ts')]),
      folder('deep', [folder('deep/a', [file('deep/a/child.ts')])]),
      folder('ab', [file('ab/child.ts')]),
      folder('literal[1]', [file('literal[1]/child.ts')]),
      folder('literal{2}', [file('literal{2}/child.ts')]),
    ],
    layers: [{ layer: 1, paths: [{ path: pattern }] }],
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
  const exactLinks = (page: ReturnType<typeof renderPage>) => [...page.detail.querySelectorAll('p button[data-file]')]
    .map(button => button.textContent);

  it.each(['?', '**/a'])('uses core exact matching and coverage for %s', (pattern) => {
    const tree = selectionTree(pattern);
    const page = renderPage(tree);
    const paths = ['a', 'a/child.ts', 'deep', 'deep/a', 'deep/a/child.ts', 'ab', 'ab/child.ts', 'literal[1]', 'literal[1]/child.ts', 'literal{2}', 'literal{2}/child.ts'];
    const expected = paths.filter(path => matchGlob(pattern, path));
    const violations = tree.violations.filter(v => (v.cycle ?? [v.from]).some(path => covers(pattern, path)));
    expect(page.$(boxSelector(pattern)).querySelector('.tag.error')?.textContent).toBe('1');
    page.click(boxSelector(pattern));
    expect(exactLinks(page)).toEqual(expected);
    expect(selectedPaths(page)).toEqual(expected.map(path => path.split('/').at(-1)));
    expect(page.matrix.querySelectorAll('thead th.sel-col')).toHaveLength(expected.length);
    expect([...page.detail.querySelectorAll('button[data-violation]')].map(button => button.textContent))
      .toEqual(violations.map(v => v.severity + v.message));
  });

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

  it('refreshes selected glob matches and discards a removed layer pattern on live updates', () => {
    const tree = selectionTree('**/a');
    const page = renderPage(tree, true);
    page.click(boxSelector('**/a'));
    const next = { ...tree, nodes: [...tree.nodes, folder('new', [folder('new/a', [file('new/a/child.ts')])])] };
    page.send('dsm', next);
    expect(exactLinks(page)).toEqual(['a', 'deep/a', 'new/a']);
    expect(page.matrix.querySelectorAll('thead th.sel-col')).toHaveLength(3);
    page.send('dsm', { ...next, layers: [{ layer: 1, paths: [{ path: '?' }] }] });
    expect(page.matrix.querySelectorAll('thead th.sel-col')).toHaveLength(0);
    page.click(boxSelector('?'));
    expect(exactLinks(page)).toEqual(['a']);
    expect(page.matrix.querySelectorAll('thead th.sel-col')).toHaveLength(1);
  });

  it('says a glob has no violations, where its box shows none', () => {
    const { click, detail } = renderPage({ ...layered, violations: [] });
    click('#layers .layer-box[data-layer-path="features%2F*"]');
    expect(detail.querySelector('h3')!.textContent).toBe('Violations');
    expect(detail.textContent).toContain('No violations.');
  });
});
