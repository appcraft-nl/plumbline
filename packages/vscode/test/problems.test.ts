import { describe, expect, it } from 'vitest';
import type { Edge, Lookalike, Violation } from '@plumbline/core';
import { importProblems, lookalikeProblems, specifierColumns } from '../src/problems.js';

const edge = (from: string, to: string, line: number, specifier = `./${to}`): Edge => ({ from, to, line, specifier });

describe('importProblems', () => {
  it('reports each import of a layer or rule violation at its line, with the reason and the fix', () => {
    const v: Violation = {
      kind: 'layer', severity: 'error', from: 'domain', to: 'web', message: 'domain (layer 2) depends on web (layer 1)',
      reason: 'The domain stays framework-free.', fix: 'Move the code into domain.', avoid: ['copying it', 'editing the rules'],
      edges: [edge('domain/a.ts', 'web/x.ts', 2), edge('domain/b.ts', 'web/y.ts', 9)],
    };
    expect(importProblems([v])).toEqual([
      {
        file: 'domain/a.ts', line: 2, specifier: './web/x.ts', target: 'web/x.ts', severity: 'error', kind: 'layer',
        message: 'domain (layer 2) depends on web (layer 1)\nThe domain stays framework-free.\nFix: Move the code into domain.\n'
          + 'Not a fix: copying it; editing the rules.',
      },
      expect.objectContaining({ file: 'domain/b.ts', line: 9, target: 'web/y.ts' }),
    ]);
  });

  it('flags only the imports that break a cycle, as a warning when cycles warn', () => {
    const ab = edge('a/x.ts', 'b/y.ts', 1);
    const ba = edge('b/y.ts', 'a/x.ts', 4);
    const v: Violation = {
      kind: 'cycle', severity: 'warn', from: 'a', to: 'a', cycle: ['a', 'b'], loop: ['b', 'a', 'b'],
      message: 'dependency cycle between a, b; remove b → a to break it', fix: 'Remove b → a.', avoid: [],
      breakAt: [{ from: 'b', to: 'a', edges: [ba] }], edges: [ab, ba],
    };
    expect(importProblems([v])).toEqual([{
      file: 'b/y.ts', line: 4, specifier: './a/x.ts', target: 'a/x.ts', severity: 'warn', kind: 'cycle',
      message: 'dependency cycle between a, b; remove b → a to break it\nFix: Remove b → a.',
    }]);
  });

  it('reports nothing without violations', () => {
    expect(importProblems([])).toEqual([]);
  });
});

describe('lookalikeProblems', () => {
  it('warns at each import of a look-alike, pointing at the original too', () => {
    const l: Lookalike = {
      file: 'app/pricing.ts', name: 'formatPrice', original: 'domain/pricing.ts', severity: 'warn',
      message: 'app/pricing.ts exports `formatPrice` like domain/pricing.ts, which ui may not import', fix: 'Call the original.',
      edges: [edge('ui/App.tsx', 'app/pricing.ts', 3, '../app/pricing')],
    };
    expect(lookalikeProblems([l])).toEqual([{
      file: 'ui/App.tsx', line: 3, specifier: '../app/pricing', target: 'app/pricing.ts', original: 'domain/pricing.ts',
      severity: 'warn', kind: 'lookalike', message: 'app/pricing.ts exports `formatPrice` like domain/pricing.ts, which ui may not import\nFix: Call the original.',
    }]);
  });
});

describe('specifierColumns', () => {
  it('finds the import specifier in its line, else spans the line', () => {
    expect(specifierColumns(`import { a } from '../web/json';`, '../web/json')).toEqual([19, 30]);
    expect(specifierColumns('  use App\\Web\\Json;', 'App\\Web\\Json')).toEqual([6, 18]);
    expect(specifierColumns('  #include <x>', 'missing')).toEqual([2, 14]);
    expect(specifierColumns('', 'missing')).toEqual([0, 0]);
  });
});
