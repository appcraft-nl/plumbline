import { describe, expect, it } from 'vitest';
import type { Dsm } from '@plumbline/core';
import { dsm, renderPage } from './page.js';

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

  it('requests additional batches after a full batch has been counted', () => {
    const nodes = Array.from({ length: 72 }, (_, i) => ({ path: `file${i}.ts`, kind: 'file' as const, children: [], files: 1 }));
    const cells = nodes.flatMap(({ path: from }) => nodes.filter(({ path: to }) => from !== to)
      .map(({ path: to }) => ({ from, to, weight: 1, edges: [{ from, to, line: 1 }] })));
    const page = renderPage({ ...tree, nodes, cells }, false, { host: 'vscode' });
    pick(page, 'uses');
    const first = requests(page)[0] as [string, string][];
    expect(first).toHaveLength(5000);
    page.post({ event: 'uses', data: first.slice(0, 100).map(([from, to]) => [from, to, 1]) });
    expect(requests(page)).toHaveLength(1);
    page.post({ event: 'uses', data: first.slice(100).map(([from, to]) => [from, to, 1]) });
    const second = requests(page)[1] as [string, string][];
    expect(second).toHaveLength(cells.length - first.length);
    expect(new Set([...first, ...second].map((pair) => JSON.stringify(pair))).size).toBe(cells.length);
  });

  it('remembers the choice in the webview state', () => {
    const first = renderPage(tree, false, { host: 'vscode' });
    pick(first, 'uses');
    const restored = renderPage(tree, false, { host: 'vscode', vscodeState: first.vscode.state });
    expect((restored.$('#weightKind') as HTMLSelectElement).value).toBe('uses');
    expect(requests(restored)).toHaveLength(1);
  });
});
