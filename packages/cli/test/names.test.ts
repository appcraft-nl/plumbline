// What a TypeScript or JavaScript file imports by name and exports itself, and how a name re-exported from a file with
// code of its own is followed to the file that defines it: src/ui importing `formatPrice` from src/app/checkout.ts,
// which re-exports it from src/domain, depends on src/domain.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildModuleGraph, checkGraph, formatEdge } from '@plumbline/core';
import { openProject } from '../src/index.js';
import { tempDir } from './helpers.js';

const ARCHITECTURE = `
layers:
  - src/ui
  - src/app
  - src/domain
rules:
  - name: UI goes through the application layer
    from: src/ui
    allow: [src/app]
`;

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function project(files: Record<string, string>) {
  dir = tempDir('names');
  for (const [path, text] of Object.entries({ 'architecture.yml': ARCHITECTURE, ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return openProject(dir);
}

const violations = async (p: Awaited<ReturnType<typeof openProject>>) => checkGraph(buildModuleGraph(p), p.config);

const DOMAIN = { 'src/domain/pricing.ts': 'export const price = (n: number) => n;\nexport const formatPrice = (n: number) => `€${n}`;\n' };
const CHECKOUT = "export async function checkout(cartId: string) {\n  return cartId;\n}\n";
const ui = (names: string, from = '../app/checkout') => ({
  'src/ui/App.tsx': `import { ${names} } from '${from}';\nexport const App = () => null;\n`,
});

describe('imported names', () => {
  it('are recorded for every form of import', async () => {
    const p = await project({
      'src/x.ts': 'export const a = 1, b = 2;\nexport default 3;\n',
      'src/imports.ts': [
        "import { a, b as c } from './x';",
        "import d, { a as e } from './x';",
        "import * as ns from './x';",
        "import './x';",
        "import type { T } from './x';",
        "export { a as f } from './x';",
        "export * from './x';",
        "export * as all from './x';",
        "const { a: g, b: h, ...rest } = require('./x');",
        "const whole = require('./x');",
        "const { a: i } = await import('./x');",
      ].join('\n') + '\n',
    });
    const f = p.files.get('src/imports.ts')!;
    expect(f.imports.map((i) => i.names)).toEqual([
      ['a', 'b'], ['default', 'a'], ['*'], [], ['T'], ['a'], ['*'], ['*'], ['a', 'b', '*'], ['*'], ['a'],
    ]);
    expect(f.edges.map((e) => e.names)).toEqual(f.imports.map((i) => i.names));
  });

  it('record which imported names the file exports again, and under what name', async () => {
    const p = await project({
      ...DOMAIN,
      'src/app/checkout.ts': "import { formatPrice, price as p } from '../domain/pricing';\nexport { formatPrice, p as cost };\n"
        + "export { price as amount } from '../domain/pricing';\n" + CHECKOUT,
    });
    const f = p.files.get('src/app/checkout.ts')!;
    expect(f.imports.map((i) => i.reexportAs)).toEqual([[['formatPrice', 'formatPrice'], ['cost', 'price']], [['amount', 'price']]]);
  });
});

describe('exported names', () => {
  it('are what a file defines and exports itself, not what it re-exports', async () => {
    const p = await project({
      ...DOMAIN,
      'src/app/exports.ts': [
        "import { formatPrice } from '../domain/pricing';",
        'export const a = 1, b = 2;',
        'export function f() {}',
        'export class C {}',
        'export interface I {}',
        'export type T = number;',
        'export enum E { X }',
        'const local = 1;',
        'export { local, local as alias, formatPrice };',
        "export { price } from '../domain/pricing';",
        'export default f;',
      ].join('\n') + '\n',
      'src/app/common.js': 'exports.send = () => 1;\nmodule.exports.receive = () => 2;\n',
    });
    expect(p.files.get('src/app/exports.ts')!.exports).toEqual(['a', 'b', 'f', 'C', 'I', 'T', 'E', 'local', 'alias', 'default']);
    expect(p.files.get('src/app/common.js')!.exports).toEqual(['send', 'receive']);
  });
});

describe('names re-exported from a file with code of its own', () => {
  it('carry an import of them on to the file that defines them', async () => {
    const p = await project({
      ...DOMAIN, ...ui('checkout, formatPrice'),
      'src/app/checkout.ts': "export { formatPrice } from '../domain/pricing';\n" + CHECKOUT,
    });
    const [v, ...rest] = await violations(p);
    expect(rest).toEqual([]);
    expect(v).toMatchObject({ kind: 'rule', from: 'src/ui', to: 'src/domain' });
    expect(v!.edges.map(formatEdge)).toEqual(['src/ui/App.tsx:1 -> src/app/checkout.ts -> src/domain/pricing.ts']);
    expect(v!.edges[0]!.names).toEqual(['formatPrice']);
  });

  it('are followed when imported and exported again, under another name too', async () => {
    const p = await project({
      ...DOMAIN, ...ui('fp'),
      'src/app/checkout.ts': "import { formatPrice } from '../domain/pricing';\nexport { formatPrice as fp };\n" + CHECKOUT,
    });
    const [v, ...rest] = await violations(p);
    expect(rest).toEqual([]);
    expect(v).toMatchObject({ kind: 'rule', from: 'src/ui', to: 'src/domain' });
    expect(v!.edges[0]!.names).toEqual(['formatPrice']);
  });

  it('are followed through `export *` to the file that exports them', async () => {
    const p = await project({
      ...DOMAIN, ...ui('formatPrice'),
      'src/app/checkout.ts': "export * from '../domain/pricing';\n" + CHECKOUT,
    });
    expect((await violations(p)).map((v) => v.edges.map(formatEdge))).toEqual([['src/ui/App.tsx:1 -> src/app/checkout.ts -> src/domain/pricing.ts']]);
  });

  it('follow chains of files and stop at re-export cycles', async () => {
    const p = await project({
      ...DOMAIN, ...ui('formatPrice'),
      'src/app/checkout.ts': "export { formatPrice } from './facade';\n" + CHECKOUT,
      'src/app/facade.ts': "export * from './checkout';\nexport { formatPrice } from '../domain/pricing';\nexport const x = 1;\n",
    });
    expect((await violations(p)).map((v) => v.edges.map(formatEdge)))
      .toEqual([['src/ui/App.tsx:1 -> src/app/checkout.ts -> src/app/facade.ts -> src/domain/pricing.ts']]);
  });

  it('leave imports of what the file defines itself alone', async () => {
    const p = await project({
      ...DOMAIN, ...ui('checkout, missing'),
      'src/app/checkout.ts': "export { formatPrice } from '../domain/pricing';\nexport * from '../domain/pricing';\n" + CHECKOUT,
    });
    expect(await violations(p)).toEqual([]);
  });

  it('leave a namespace import of the file alone', async () => {
    const p = await project({
      ...DOMAIN,
      'src/ui/App.tsx': "import * as app from '../app/checkout';\nexport const App = () => app;\n",
      'src/app/checkout.ts': "export { formatPrice } from '../domain/pricing';\n" + CHECKOUT,
    });
    expect(await violations(p)).toEqual([]);
  });
});
