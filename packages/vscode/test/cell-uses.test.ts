import { describe, expect, it } from 'vitest';
import { cellUses, edgesBetween, type UsesOf } from '../src/cell-uses.js';

const data: Record<string, UsesOf | undefined> = {
  'lib/a.ts': new Map([['app/x.ts', 3], ['app/y.ts', 1]]),
  'lib/b.ts': new Map([['app/x.ts', 2]]),
  'lib/c.rb': undefined, // no language server
};
const usesOf = async (target: string) => data[target];

describe('cellUses', () => {
  it('sums the references of each importing file into each imported file, once per pair', async () => {
    const edges = [
      { from: 'app/x.ts', to: 'lib/a.ts' }, { from: 'app/x.ts', to: 'lib/a.ts' }, // two imports, one pair
      { from: 'app/y.ts', to: 'lib/a.ts' }, { from: 'app/x.ts', to: 'lib/b.ts' },
    ];
    expect(await cellUses(usesOf, edges)).toBe(6);
  });

  it('counts 0 for an import whose names are never used, and leaves out targets without data', async () => {
    expect(await cellUses(usesOf, [{ from: 'app/z.ts', to: 'lib/b.ts' }, { from: 'app/z.ts', to: 'lib/c.rb' }])).toBe(0);
  });

  it('has no weight when no target has data', async () => {
    expect(await cellUses(usesOf, [{ from: 'app/x.ts', to: 'lib/c.rb' }])).toBeUndefined();
    expect(await cellUses(usesOf, [])).toBeUndefined();
  });
});

describe('edgesBetween', () => {
  const cells = [
    { from: 'app', to: 'lib', edges: [{ from: 'app/x.ts', to: 'lib/a.ts' }, { from: 'app/sub/y.ts', to: 'lib/b.ts' }] },
    { from: 'lib/a.ts', to: 'lib/b.ts', edges: [{ from: 'lib/a.ts', to: 'lib/b.ts' }] },
  ];

  it("gives a sibling cell's own imports", () => {
    expect(edgesBetween(cells, 'app', 'lib')).toEqual(cells[0]!.edges);
  });

  it('gathers the imports between paths that are not siblings, from every cell', () => {
    expect(edgesBetween(cells, 'app/sub', 'lib')).toEqual([{ from: 'app/sub/y.ts', to: 'lib/b.ts' }]);
    expect(edgesBetween(cells, 'lib/a.ts', 'lib/b.ts')).toEqual([{ from: 'lib/a.ts', to: 'lib/b.ts' }]);
    expect(edgesBetween(cells, 'app', 'lib/a.ts')).toEqual([{ from: 'app/x.ts', to: 'lib/a.ts' }]);
    expect(edgesBetween(cells, 'lib', 'app')).toEqual([]);
  });
});
