// Files that only re-export (`export … from`) forward their importers to what they re-export: a rule that keeps
// src/ui out of src/domain also holds when src/ui imports a re-export of src/domain from src/app.
import { cpSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDsm, buildModuleGraph, checkGraph, checkImport, formatEdge } from '@plumbline/core';
import { openProject } from '../src/index.js';
import { example, expectImportParity, tempDir, writeProjectFiles } from './helpers.js';

const ARCHITECTURE = `
layers:
  - path: src/ui
    responsibility: Screens.
  - path: src/app
    responsibility: Use cases.
  - path: src/domain
    responsibility: Business rules.
rules:
  - name: UI goes through the application layer
    from: src/ui
    allow: [src/app]
`;

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function project(files: Record<string, string>) {
  dir = tempDir('pass-through');
  writeProjectFiles(dir, { 'architecture.yml': ARCHITECTURE, ...files });
  return openProject(dir);
}

const DOMAIN = { 'src/domain/pricing.ts': 'export const price = (n: number) => n;\nexport type Money = number;\n' };
const UI = { 'src/ui/App.tsx': "import { price } from '../app/pricing';\nexport const App = () => price(1);\n" };
const violations = async (p: Awaited<ReturnType<typeof openProject>>) => checkGraph(buildModuleGraph(p), p.config);

describe('pass-through files', () => {
  it('are files with only re-exports', async () => {
    const p = await project({
      ...DOMAIN,
      'src/app/named.ts': "// Re-exports only.\nexport { price } from '../domain/pricing';\n",
      'src/app/star.ts': "export * from '../domain/pricing';\nexport * as pricing from '../domain/pricing';\n",
      'src/app/types.ts': "export type { Money } from '../domain/pricing';\n",
      'src/app/facade.ts': "export { price } from '../domain/pricing';\nexport const total = 1;\n",
      'src/app/wrapper.ts': "import { price } from '../domain/pricing';\nexport const charge = (n: number) => price(n);\n",
      'src/app/empty.ts': '// nothing yet\n',
    });
    const passThrough = (path: string) => p.files.get(path)?.passThrough ?? false;
    expect(['named', 'star', 'types'].map((f) => passThrough(`src/app/${f}.ts`))).toEqual([true, true, true]);
    expect(['facade', 'wrapper', 'empty'].map((f) => passThrough(`src/app/${f}.ts`))).toEqual([false, false, false]);
  });

  it('mark re-exports on their imports and edges', async () => {
    const p = await project({ ...DOMAIN, 'src/app/facade.ts': "export { price } from '../domain/pricing';\nimport type { Money } from '../domain/pricing';\n" });
    const f = p.files.get('src/app/facade.ts')!;
    expect(f.imports.map((i) => i.reexport ?? false)).toEqual([true, false]);
    expect(f.edges.map((e) => e.reexport ?? false)).toEqual([true, false]);
  });

  it('do not let an import through a rule the re-exported file breaks', async () => {
    const p = await project({ ...DOMAIN, ...UI, 'src/app/pricing.ts': "export { price } from '../domain/pricing';\n" });
    const [v, ...rest] = await violations(p);
    expect(rest).toEqual([]);
    expect(v).toMatchObject({ kind: 'rule', from: 'src/ui', to: 'src/domain' });
    expect(v!.edges.map(formatEdge)).toEqual(['src/ui/App.tsx:1 -> src/app/pricing.ts -> src/domain/pricing.ts']);
    expect(v!.fix).toBe('src/ui uses `price` from src/domain/pricing.ts: call it from code in src/app that does what src/ui needs, '
      + 'or move it to src/ui if only src/ui needs it. Ensure a good layer-boundary fit by refactoring the logic that is now inside "Screens" towards "Use cases". src/app/pricing.ts only passes it on: importing it there counts as importing src/domain.');
  });

  it('follow chains of re-exports and stop at re-export cycles', async () => {
    const p = await project({
      ...DOMAIN, ...UI,
      'src/app/pricing.ts': "export * from './more';\n",
      'src/app/more.ts': "export * from '../domain/pricing';\nexport * from './pricing';\n",
    });
    const [v, ...rest] = await violations(p);
    expect(rest).toEqual([]);
    expect(v!.edges.map(formatEdge)).toEqual(['src/ui/App.tsx:1 -> src/app/pricing.ts -> src/app/more.ts -> src/domain/pricing.ts']);
  });

  it('keep a facade with code of its own as the boundary', async () => {
    const p = await project({
      ...DOMAIN, ...UI,
      'src/app/pricing.ts': "import { price as p } from '../domain/pricing';\nexport const price = (n: number) => p(n) * 2;\n",
    });
    expect(await violations(p)).toEqual([]);
  });

  it('mark the cell of the import to change, and leave the matrix and cycles to direct imports', async () => {
    const p = await project({ ...DOMAIN, ...UI, 'src/app/pricing.ts': "export { price } from '../domain/pricing';\n" });
    const dsm = buildDsm(p);
    expect(dsm.cells).toContainEqual(expect.objectContaining({ from: 'src/ui', to: 'src/app', violation: 'error' }));
    expect(dsm.cells.find((c) => c.from === 'src/ui' && c.to === 'src/domain')).toBeUndefined();
    expect(dsm.stats.errors).toBe(1);
  });

  it.each([
    { names: ['cost'], statement: "import { cost } from '../app/pricing';" },
    { names: [], statement: "import '../app/pricing';" },
    { names: ['*'], statement: "import * as pricing from '../app/pricing';" },
  ])('matches an actual import through a cyclic barrel for $names', async ({ names, statement }) => {
    const p = await project({
      ...DOMAIN,
      'src/app/pricing.ts': "export * from './more';",
      'src/app/more.ts': "export { price as cost } from '../domain/pricing';\nexport * from './pricing';",
    });
    const actual = await expectImportParity(p, 'src/ui/Cart.tsx', 'src/app/pricing.ts', names, statement);
    expect(actual).toHaveLength(1);
    expect(actual[0]!.edges).toEqual([expect.objectContaining({
      from: 'src/ui/Cart.tsx', to: 'src/domain/pricing.ts', line: 1, specifier: '../app/pricing',
      via: ['src/app/pricing.ts', 'src/app/more.ts'], names: names[0] === 'cost' ? ['price'] : names,
    })]);
  });

  it('translates type-only aliases while still checking every destination of a barrel', async () => {
    const p = await project({
      ...DOMAIN,
      'src/domain/other.ts': 'export const other = 1;',
      'src/app/pricing.ts': "export type { Money as Cost } from '../domain/pricing';\nexport { other } from '../domain/other';",
    });
    const actual = await expectImportParity(p, 'src/ui/Cart.tsx', 'src/app/pricing.ts', ['Cost'],
      "import type { Cost } from '../app/pricing';");
    expect(actual).toHaveLength(1);
    expect(actual[0]!.edges).toEqual([
      expect.objectContaining({ to: 'src/domain/pricing.ts', names: ['Money'], types: ['Money'] }),
      expect.objectContaining({ to: 'src/domain/other.ts', names: [] }),
    ]);
  });

  it('are followed when asking whether an import is allowed', async () => {
    const p = await project({ ...DOMAIN, 'src/app/pricing.ts': "export { price } from '../domain/pricing';\n" });
    const check = checkImport(p, 'src/ui/Cart.tsx', 'src/app/pricing.ts');
    expect(check.allowed).toBe(false);
    expect(check.violations[0]).toMatchObject({ kind: 'rule', from: 'src/ui', to: 'src/domain' });
    expect(check.violations[0]!.fix).toMatch(/ src\/app\/pricing\.ts only passes it on: importing it there counts as importing src\/domain\.$/);
    expect(checkImport(p, 'src/ui/Cart.tsx', 'src/app').allowed).toBe(true);
  });
});

describe('TypeScript example', () => {
  it('still reports the UI rule when the UI imports a re-export of the domain from the app layer', async () => {
    dir = tempDir('example');
    cpSync(example('ts-shop'), dir, { recursive: true });
    writeFileSync(join(dir, 'src/app/pricing.ts'), "export { formatPrice } from '../domain/pricing';\n");
    writeFileSync(join(dir, 'src/ui/App.tsx'), "import { checkout } from '../app/checkout';\nimport { formatPrice } from '../app/pricing';\n"
      + "export function App() {\n  return <button onClick={() => checkout('cart-1')}>Pay {formatPrice(10)}</button>;\n}\n");
    const p = await openProject(dir);
    const rule = (await violations(p)).find((v) => v.kind === 'rule')!;
    expect(rule).toMatchObject({ from: 'src/ui', to: 'src/domain' });
    expect(rule.edges.map(formatEdge)).toEqual(['src/ui/App.tsx:2 -> src/app/pricing.ts -> src/domain/pricing.ts']);
  });
});
