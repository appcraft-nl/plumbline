// What a TypeScript or JavaScript file imports by name and exports itself, and how a name re-exported from a file with
// code of its own is followed to the file that defines it: src/ui importing `formatPrice` from src/app/checkout.ts,
// which re-exports it from src/domain, depends on src/domain.
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildModuleGraph, checkGraph, checkImport, formatEdge } from '@plumbline/core';
import { createServer } from '@plumbline/mcp';
import { openProject } from '../src/index.js';
import { bin, tempDir } from './helpers.js';

const ARCHITECTURE = `
layers:
  - path: src/ui
  - path: src/app
  - path: src/domain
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

  it('record the members used on a namespace, a whole require() or import(), and in types', async () => {
    const p = await project({
      'src/x.ts': 'export const a = 1, b = 2;\nexport type T = number;\n',
      'src/uses.ts': [
        "import * as ns from './x';",
        "const whole = require('./x');",
        "const later = await import('./x');",
        "import unused = require('./x');",
        'export const v: ns.T = ns.a + whole.b + later.a;',
      ].join('\n') + '\n',
    });
    expect(p.files.get('src/uses.ts')!.imports.map((i) => i.names)).toEqual([['T', 'a'], ['b'], ['a'], ['*']]);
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

  it('are followed from the members a namespace import uses', async () => {
    const p = await project({
      ...DOMAIN,
      'src/ui/App.tsx': "import * as app from '../app/checkout';\nexport const App = () => app.checkout(app.formatPrice(1));\n",
      'src/app/checkout.ts': "export { formatPrice } from '../domain/pricing';\n" + CHECKOUT,
    });
    expect(p.files.get('src/ui/App.tsx')!.imports[0]!.names).toEqual(['checkout', 'formatPrice']);
    expect((await violations(p)).map((v) => v.edges.map(formatEdge))).toEqual([['src/ui/App.tsx:1 -> src/app/checkout.ts -> src/domain/pricing.ts']]);
  });

  it('leave a namespace import alone when it is used other than by its members', async () => {
    const p = await project({
      ...DOMAIN,
      'src/ui/App.tsx': "import * as app from '../app/checkout';\nexport const App = () => [app, app.formatPrice];\n",
      'src/app/checkout.ts': "export { formatPrice } from '../domain/pricing';\n" + CHECKOUT,
    });
    expect(p.files.get('src/ui/App.tsx')!.imports[0]!.names).toEqual(['formatPrice', '*']);
    expect((await violations(p)).length).toBe(1);
  });
});

describe('asking whether an import is allowed', () => {
  const CHECKOUT_REEXPORTS = { ...DOMAIN, 'src/app/checkout.ts': "export { formatPrice } from '../domain/pricing';\n" + CHECKOUT };

  it('follows the names to import to the files that define them', async () => {
    const p = await project(CHECKOUT_REEXPORTS);
    const check = checkImport(p, 'src/ui/Cart.tsx', 'src/app/checkout.ts', undefined, ['checkout', 'formatPrice']);
    expect(check.allowed).toBe(false);
    expect(check.violations).toEqual([expect.objectContaining({ kind: 'rule', from: 'src/ui', to: 'src/domain', edges: [] })]);
    expect(check.violations[0]!.fix).toBe('src/ui uses `formatPrice` from src/domain/pricing.ts: call it from code in src/app that does what '
      + 'src/ui needs, or move it to src/ui if only src/ui needs it. Ensure a good layer-boundary fit by refactoring the logic that is now inside "src/ui" towards "src/app". src/app/checkout.ts only passes it on: importing it there counts as importing src/domain.');
    expect(checkImport(p, 'src/ui/Cart.tsx', 'src/app/checkout.ts', undefined, ['checkout']).allowed).toBe(true);
  });

  it('without names, lists what the file passes on from paths the importer may not use', async () => {
    const p = await project({ ...CHECKOUT_REEXPORTS, 'src/app/more.ts': "export * from './checkout';\nexport const more = 1;\n" });
    const check = checkImport(p, 'src/ui/Cart.tsx', 'src/app/more.ts');
    expect(check.allowed).toBe(true);
    expect(check.reexports).toEqual([{ name: 'formatPrice', file: 'src/domain/pricing.ts' }]);
    expect(checkImport(p, 'src/app/orders.ts', 'src/app/more.ts').reexports).toBeUndefined();
  });

  it('takes names in the MCP tool and the CLI', async () => {
    const p = await project(CHECKOUT_REEXPORTS);
    const server = createServer(p);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    const call = async (args: Record<string, unknown>) =>
      JSON.parse(((await client.callTool({ name: 'can_import', arguments: args })).content as { text: string }[])[0]!.text);
    expect((await call({ from: 'src/ui/Cart.tsx', to: 'src/app/checkout.ts', names: ['formatPrice'] })).allowed).toBe(false);
    const unnamed = await call({ from: 'src/ui/Cart.tsx', to: 'src/app/checkout.ts' });
    expect(unnamed.allowed).toBe(true);
    expect(unnamed.advice).toBe('Allowed, but src/app/checkout.ts passes on `formatPrice` from src/domain/pricing.ts, which src/ui may not '
      + 'import: importing that name from it counts as importing it from there.');
    const cli = (...args: string[]) => spawnSync(process.execPath, [bin, 'can-import', ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
    expect(cli('src/ui/Cart.tsx', 'src/app/checkout.ts', '--names', 'checkout,formatPrice').status).toBe(1);
    const ok = cli('src/ui/Cart.tsx', 'src/app/checkout.ts');
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain('passes on `formatPrice` from src/domain/pricing.ts');
  });
});
