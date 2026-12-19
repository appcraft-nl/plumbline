import { describe, expect, it } from 'vitest';
import { cellUses, type UsesOf } from '../src/cell-uses.js';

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
