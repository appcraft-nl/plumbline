// How Plumbline chooses one fix per violation from what the code says about each name that crosses it, in a fixed
// order: move types, move, demote, invert, escalate, split, and otherwise call it a design decision.
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { buildModuleGraph, checkGraph, chooseFix, type Edge } from '@plumbline/core';
import { openProject } from '../src/index.js';
import { example, tempDir, writeProjectFiles } from './helpers.js';

const ARCHITECTURE = `
layers:
  - path: src/app
    responsibility: Use cases.
  - siblings:
      - path: src/orders
        responsibility: Orders.
      - path: src/stock
        responsibility: Stock.
  - path: src/domain
    responsibility: Business rules.
`;

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function project(files: Record<string, string>, architecture = ARCHITECTURE) {
  dir = tempDir('fix-choice');
  writeProjectFiles(dir, { 'architecture.yml': architecture, ...files });
  return openProject(dir);
}

/** The fix chosen for what `from` imports from `to`, and the violation it is given in. */
async function choose(files: Record<string, string>, from: string, to: string, architecture?: string) {
  const p = await project(files, architecture);
  const graph = buildModuleGraph(p);
  const edges: Edge[] = graph.deps.get(from)?.get(to) ?? [];
  const violation = checkGraph(graph, p.config).find((v) => v.kind !== 'cycle' && v.from === from && v.to === to);
  return { choice: chooseFix(graph, p.config, { from, to, edges }), violation };
}

const ORDER = (imports: string) => `${imports}\nexport class Order {}\n`;

describe('the fix for a violation', () => {
  it('moves types down when only types cross', async () => {
    const { choice, violation } = await choose({
      'src/orders/customer.ts': 'export interface Customer { id: string }\n',
      'src/domain/order.ts': ORDER("import type { Customer } from '../orders/customer';"),
    }, 'src/domain', 'src/orders');
    expect(choice).toMatchObject({ technique: 'move-types', confidence: 'high', target: 'src/domain' });
    expect(violation).toMatchObject({ technique: 'move-types', confidence: 'high' });
    expect(violation!.fix).toBe('Keep src/domain independent of src/orders. Only types cross: move `Customer` from '
      + 'src/orders/customer.ts into src/domain.');
  });

  it('declares the type it needs for a class it only uses as a type', async () => {
    const { violation } = await choose({
      'src/orders/cart.ts': "import { writeFileSync } from 'node:fs';\nexport class Cart { save() { writeFileSync('c', ''); } }\n",
      'src/domain/order.ts': ORDER("import type { Cart } from '../orders/cart';"),
    }, 'src/domain', 'src/orders');
    expect(violation).toMatchObject({ technique: 'move-types', confidence: 'high' });
    expect(violation!.fix).toBe('Keep src/domain independent of src/orders. `Cart` from src/orders/cart.ts is only used as a type: '
      + 'declare the type src/domain needs in src/domain (an interface the class satisfies) and import that instead.');
  });

  it('moves a value only the importer uses into the importer', async () => {
    const { choice, violation } = await choose({
      'src/orders/money.ts': 'export const round = (n: number) => Math.round(n);\n',
      'src/domain/order.ts': ORDER("import { round } from '../orders/money';"),
    }, 'src/domain', 'src/orders');
    expect(choice).toMatchObject({ technique: 'move', confidence: 'high', target: 'src/domain' });
    expect(violation!.fix).toBe('Keep src/domain independent of src/orders. Move `round` from src/orders/money.ts into src/domain: '
      + 'only src/domain uses it, it does no I/O, and its file imports nothing else from src/orders.');
  });

  it('demotes a pure value both sides use to a path both may depend on', async () => {
    const { choice, violation } = await choose({
      'src/stock/sku.ts': 'export const sku = (id: string) => id.toUpperCase();\n',
      'src/stock/level.ts': "import { sku } from './sku';\nexport const level = (id: string) => sku(id).length;\n",
      'src/orders/place.ts': "import { sku } from '../stock/sku';\nexport const place = (id: string) => sku(id);\n",
    }, 'src/orders', 'src/stock');
    expect(choice).toMatchObject({ technique: 'demote', confidence: 'high', target: 'src/domain' });
    expect(violation!.fix).toBe('Keep src/orders and src/stock independent. Move `sku` from src/stock/sku.ts down into src/domain: '
      + 'it does no I/O and its file imports nothing else from src/stock, and src/stock/level.ts uses it too, which may still import it there.');
  });

  it('inverts a dependency on code that reaches I/O', async () => {
    const { choice, violation } = await choose({
      'src/orders/audit.ts': "import { appendFileSync } from 'node:fs';\nexport const audit = (m: string) => appendFileSync('a.log', m);\n",
      'src/domain/order.ts': ORDER("import { audit } from '../orders/audit';"),
    }, 'src/domain', 'src/orders');
    expect(choice).toMatchObject({ technique: 'invert', confidence: 'high', target: 'src/domain' });
    expect(violation!.fix).toBe('Keep src/domain independent of src/orders. Invert the dependency on `audit` from src/orders/audit.ts, '
      + 'which does I/O (src/orders/audit.ts imports node:fs): declare what src/domain needs in src/domain (an interface or a '
      + 'function type), implement it in src/orders, and pass the implementation in from a layer above both (src/app).');
  });

  const RESERVE = {
    'src/stock/level.ts': 'export const level = (id: string) => id.length;\n',
    'src/orders/lines.ts': 'export const lines = (id: string) => [id];\n',
    'src/stock/reserve.ts': "import { level } from './level';\nimport { lines } from '../orders/lines';\n"
      + 'export const reserve = (id: string) => lines(id).map(level);\n',
    'src/orders/place.ts': "import { reserve } from '../stock/reserve';\nexport const place = (id: string) => reserve(id);\n",
  };

  it('escalates the code that uses a name whose file imports from both sides into a layer above both', async () => {
    const { choice, violation } = await choose(RESERVE, 'src/orders', 'src/stock');
    expect(choice).toMatchObject({ technique: 'escalate', confidence: 'high', target: 'src/app' });
    // It also closes the cycle between the two, which the fix then says.
    expect(violation!.fix).toContain('Keep src/orders and src/stock independent. Escalate the code in src/orders that uses `reserve` '
      + 'from src/stock/reserve.ts: its file imports from both src/orders and src/stock, so it cannot move into src/orders. '
      + 'Move src/orders/place.ts into a layer above both (src/app), which may import both. This import');
  });

  it('is less sure about escalating code that the rest of its path needs', async () => {
    const { choice, violation } = await choose({
      ...RESERVE, 'src/orders/menu.ts': "import { place } from './place';\nexport const menu = () => place('x');\n",
    }, 'src/orders', 'src/stock');
    expect(choice).toMatchObject({ technique: 'escalate', confidence: 'low' });
    expect(violation!.fix).toContain('which may import both. Check first that nothing else in src/orders needs that code.');
  });

  it('splits a few files that need nothing else out of a large module', async () => {
    const { choice, violation } = await choose({
      'src/orders/rates.ts': 'export const rate = 0.21;\n',
      'src/orders/tax.ts': "import { rate } from './rates';\nexport const tax = (n: number) => n * rate;\n",
      'src/orders/place.ts': "import { tax } from './tax';\nimport { list } from './list';\nexport const place = (n: number) => tax(n) + list().length;\n",
      'src/orders/list.ts': 'export const list = () => [1];\n',
      'src/orders/ship.ts': "import { list } from './list';\nexport const ship = () => list();\n",
      'src/domain/order.ts': ORDER("import { tax } from '../orders/tax';"),
    }, 'src/domain', 'src/orders');
    expect(choice).toMatchObject({ technique: 'split', confidence: 'low', target: 'src/domain' });
    expect(violation!.fix).toBe('Keep src/domain independent of src/orders. Split src/orders: `tax` from src/orders/tax.ts needs only '
      + 'src/orders/rates.ts, and those files import nothing else from src/orders. Move src/orders/tax.ts and src/orders/rates.ts '
      + 'out of src/orders into src/domain. Check first that src/orders has no other reason to keep them.');
  });

  it('calls it a design decision when a name needs most of its module', async () => {
    const { choice, violation } = await choose({
      'src/orders/rates.ts': 'export const rate = 0.21;\n',
      'src/orders/tax.ts': "import { rate } from './rates';\nexport const tax = (n: number) => n * rate;\n",
      'src/orders/place.ts': "import { tax } from './tax';\nexport const place = (n: number) => tax(n);\n",
      'src/domain/order.ts': ORDER("import { tax } from '../orders/tax';"),
    }, 'src/domain', 'src/orders');
    expect(choice).toMatchObject({ technique: 'design-decision', confidence: 'none' });
    expect(choice!.target).toBeUndefined();
    expect(violation!.fix).toBe('Keep src/domain independent of src/orders. Where `tax` from src/orders/tax.ts belongs is a design '
      + 'decision: its file needs src/orders/rates.ts, which is most of src/orders. Ask the user how src/domain and src/orders '
      + 'should depend on each other before changing code; do not merge them.');
  });

  it('calls it a design decision when two paths import each other heavily', async () => {
    const many = (prefix: string, to: string) => Object.fromEntries(Array.from({ length: 5 }, (_, i) => [
      `src/${prefix}/${prefix}${i}.ts`, `import { ${to}${i} } from '../${to}/${to}${i}';\nexport const ${prefix}${i} = () => ${to}${i};\n`,
    ]));
    const { choice, violation } = await choose({ ...many('orders', 'stock'), ...many('stock', 'orders') }, 'src/orders', 'src/stock');
    expect(choice).toMatchObject({ technique: 'design-decision', confidence: 'none' });
    expect(violation!.fix).toContain('Keep src/orders and src/stock independent. How they depend on each other is a design decision: '
      + 'they import each other heavily (5 imports one way, 5 the other). Ask the user how src/orders and src/stock should depend '
      + 'on each other before changing code; do not merge them.');
  });

  it('gives each name its own technique, and the violation the one that needs most', async () => {
    const { choice, violation } = await choose({
      'src/orders/customer.ts': 'export interface Customer { id: string }\n',
      'src/orders/audit.ts': "import { appendFileSync } from 'node:fs';\nexport const audit = (m: string) => appendFileSync('a.log', m);\n",
      'src/domain/order.ts': ORDER("import type { Customer } from '../orders/customer';\nimport { audit } from '../orders/audit';"),
    }, 'src/domain', 'src/orders');
    expect(choice!.names.map((n) => [n.signals.name, n.technique])).toEqual([['Customer', 'move-types'], ['audit', 'invert']]);
    expect(violation).toMatchObject({ technique: 'invert', confidence: 'high' });
    expect(violation!.fix).toMatch(/^Keep src\/domain independent of src\/orders\. Move the type `Customer` from src\/orders\/customer\.ts into src\/domain\. Invert the dependency on `audit`/);
  });

  it('is left to the agent without imports to go by, as before an import is written', async () => {
    const p = await project({ 'src/orders/a.ts': 'export const a = 1;\n' });
    expect(chooseFix(buildModuleGraph(p), p.config, { from: 'src/domain', to: 'src/orders', edges: [] })).toBeUndefined();
  });
});

describe('the fix for code whose I/O is a global', () => {
  it('inverts it instead of calling it pure', async () => {
    const { violation } = await choose({
      'src/orders/rates.ts': 'export const loadRate = async (c: string) => Number(await (await fetch(c)).text());\n',
      'src/domain/order.ts': ORDER("import { loadRate } from '../orders/rates';"),
    }, 'src/domain', 'src/orders');
    expect(violation).toMatchObject({ technique: 'invert', confidence: 'high' });
    expect(violation!.fix).toContain('Invert the dependency on `loadRate` from src/orders/rates.ts, which does I/O '
      + '(src/orders/rates.ts uses the global `fetch`)');
  });
});

describe('the fix in a language whose plugin reports only imports', () => {
  const TEXT = 'def slugify(s):\n    return s.lower()\n\ndef title(s):\n    return slugify(s).title()\n';

  it('moves with low confidence, and says what to check first', async () => {
    const { violation } = await choose({
      'src/orders/text.py': TEXT, 'src/domain/record.py': 'from src.orders.text import slugify\n',
    }, 'src/domain', 'src/orders');
    expect(violation).toMatchObject({ technique: 'move', confidence: 'low' });
    expect(violation!.fix).toBe('Keep src/domain independent of src/orders. Move `slugify` from src/orders/text.py into src/domain: '
      + 'only src/domain imports it, it imports nothing that does I/O, and its file imports nothing else from src/orders. '
      + 'Check first, since Plumbline sees only the imports of this language: if it does I/O without an import (a built-in), '
      + 'invert the dependency instead; if other code in src/orders uses it, that code can import it from src/domain.');
  });

  it('names the shared path for a sibling, which may not import it back', async () => {
    const { violation } = await choose({
      'src/stock/text.py': TEXT, 'src/orders/place.py': 'from src.stock.text import slugify\n',
    }, 'src/orders', 'src/stock');
    expect(violation).toMatchObject({ technique: 'move', confidence: 'low' });
    expect(violation!.fix).toContain('if other code in src/stock uses it, move it into src/domain instead.');
  });

  it('demotes with low confidence, and says to check for I/O', async () => {
    const { violation } = await choose({
      'src/stock/text.py': TEXT, 'src/orders/place.py': 'from src.stock.text import slugify\n',
      'src/stock/level.py': 'from src.stock.text import slugify\n',
    }, 'src/orders', 'src/stock');
    expect(violation).toMatchObject({ technique: 'demote', confidence: 'low' });
    expect(violation!.fix).toContain('Check first, since Plumbline sees only the imports of this language: if it does I/O without an import '
      + '(a built-in), invert the dependency instead.');
    expect(violation!.fix).not.toContain('it does no I/O');
  });
});

describe('the fix for a cycle', () => {
  it('is chosen for each import that breaks it', async () => {
    const p = await project({
      'src/a/x.ts': "import { y } from '../b/y';\nexport const x = () => y();\n",
      'src/b/y.ts': 'export const y = () => 1;\n',
      'src/b/z.ts': "import { x } from '../a/x';\nimport { y } from './y';\nexport const z = () => x() + y();\n",
    }, 'cycles: warn\n');
    const cycle = checkGraph(buildModuleGraph(p), p.config).find((v) => v.kind === 'cycle')!;
    expect(cycle.breakAt!.map((b) => `${b.from} → ${b.to}`)).toEqual(['src/a → src/b']);
    expect(cycle).toMatchObject({ technique: 'demote', confidence: 'low' });
    expect(cycle.fix).toBe('Remove src/a → src/b. Move `y` from src/b/y.ts down into a path both may depend on: it does no I/O '
      + 'and its file imports nothing else from src/b, and src/b/z.ts uses it too, which may still import it there.');
  });
});

describe('the TypeScript example', () => {
  it('inverts the domain\'s dependency on the audit log, which writes a file', async () => {
    const p = await openProject(example('ts-shop'));
    const layer = checkGraph(buildModuleGraph(p), p.config).find((v) => v.kind === 'layer')!;
    expect(layer).toMatchObject({ technique: 'invert', confidence: 'high' });
    expect(layer.fix).toMatch(/^Keep src\/domain independent of src\/infra\/db\.ts\. Invert the dependency on `audit` from src\/infra\/db\.ts, which does I\/O \(src\/infra\/db\.ts imports node:fs\)/);
  });

  it('demotes shared code to a layer of one path, past siblings that split the layer below', async () => {
    const architecture = (lowest: string) => ['  - siblings:', '      - {path: src/orders, responsibility: Orders.}', '      - {path: src/stock, responsibility: Stock.}',
      '  - siblings:', '      - {path: src/domain/rooms, responsibility: Rooms.}', '      - {path: src/domain/rota, responsibility: Rota.}', lowest].join('\n');
    const files = {
      'src/stock/sku.ts': 'export const sku = (id: string) => id.toUpperCase();\n',
      'src/stock/level.ts': "import { sku } from './sku';\nexport const level = (id: string) => sku(id).length;\n",
      'src/orders/place.ts': "import { sku } from '../stock/sku';\nexport const place = (id: string) => sku(id);\n",
    };
    const shared = await choose(files, 'src/orders', 'src/stock', `layers:\n${architecture('  - {path: src/shared, responsibility: Helpers.}')}\n`);
    expect(shared.choice).toMatchObject({ technique: 'demote', target: 'src/shared' });
    rmSync(dir, { recursive: true, force: true });
    const siblingsOnly = await choose(files, 'src/orders', 'src/stock', `layers:\n${architecture('')}\n`);
    expect(siblingsOnly.choice).toMatchObject({ technique: 'demote', target: 'src/domain/rooms or src/domain/rota' });
  });
});
