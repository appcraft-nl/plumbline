import { cpSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDsm, buildModuleGraph, checkGraph, checkImport, dependencies, formatEdge, orderModules } from '@plumbline/core';
import { openProject } from '../src/index.js';
import { example, repo, tempDir } from './helpers.js';

const messages = (vs: { message: string }[]) => vs.map((v) => v.message).sort();

describe('TypeScript example', () => {
  it('resolves relative, alias, require and dynamic imports', async () => {
    const p = await openProject(example('ts-shop'));
    const edges = p.edges().map((e) => `${e.from} -> ${e.to}`);
    expect(edges).toContain('src/ui/App.tsx -> src/domain/pricing.ts'); // @/ path alias
    expect(edges).toContain('src/app/checkout.ts -> src/infra/mailer.js'); // dynamic import()
    expect(edges).toContain('src/infra/mailer.js -> src/domain/pricing.ts'); // require()
    expect(edges).toContain('src/infra/db.ts -> src/domain/order.ts'); // import type
    expect(p.files.get('src/infra/db.ts')?.external.map((r) => r.specifier)).toEqual(['node:fs']); // audit writes to a file
    expect(buildDsm(p).stats.externalImports).toBe(1);
  });

  it('reports the layer violation, the rule violation and the cycle', async () => {
    const p = await openProject(example('ts-shop'));
    const dsm = buildDsm(p);
    expect(dsm.nodes[0]?.children.map((m) => m.path)).toEqual(['src/ui', 'src/app', 'src/infra', 'src/domain']);
    expect(messages(dsm.violations)).toEqual([
      'dependency cycle between src/domain (Business rules.), src/infra/db.ts (Storage.), caused by the layer violation src/domain → src/infra/db.ts: fixing that breaks it',
      'src/domain (layer 4: Business rules.) depends on src/infra/db.ts (layer 3: Storage.), but layers may only depend on layers below them',
      'src/ui (Screens and user interaction.) depends on src/domain (Business rules.), which breaks the rule "UI goes through the application layer"',
    ]);
  });

  it('gives the matrix the responsibility of each declared path, and the layers in order', async () => {
    const dsm = buildDsm(await openProject(example('ts-shop')));
    const src = dsm.nodes[0]!;
    const responsibilities = Object.fromEntries(src.children.map((n) => [n.path, n.responsibility]));
    expect(responsibilities).toEqual({ 'src/ui': 'Screens and user interaction.', 'src/app': 'Use cases; coordinates the domain and the adapters.', 'src/infra': undefined, 'src/domain': 'Business rules.' });
    expect(src.children.find((n) => n.path === 'src/infra')!.children.map((n) => [n.path, n.responsibility])).toEqual([
      ['src/infra/db.ts', 'Storage.'], ['src/infra/mailer.js', 'Email.'],
    ]);
    expect(dsm.layers[2]).toEqual({ layer: 3, paths: [{ path: 'src/infra/db.ts', responsibility: 'Storage.' }, { path: 'src/infra/mailer.js', responsibility: 'Email.' }] });
    expect(dsm.layers.map((l) => l.paths.map((p) => p.path))).toEqual([['src/ui'], ['src/app'], ['src/infra/db.ts', 'src/infra/mailer.js'], ['src/domain']]);
  });

  it('says a cycle is caused by the layer violation that closes it, and keeps its allowed imports', async () => {
    const p = await openProject(example('ts-shop'));
    const vs = checkGraph(buildModuleGraph(p), p.config);
    const cycle = vs.find((v) => v.kind === 'cycle')!;
    expect(cycle.severity).toBe('warn'); // still counted and shown
    expect(cycle.causedBy).toEqual([{ kind: 'layer', from: 'src/domain', to: 'src/infra/db.ts' }]);
    expect(cycle.fix).toBe(
      'Fix the layer violation src/domain → src/infra/db.ts: that breaks the cycle. Keep the cycle\'s other imports: '
      + 'src/infra/db.ts → src/domain (`Order` from src/domain/order.ts) is allowed.',
    );
    expect(cycle.avoid[0]).toBe(
      'removing src/infra/db.ts → src/domain to break the cycle, or copying or retyping `Order` in src/infra/db.ts instead '
      + 'of importing it: that import is allowed',
    );
    const layer = vs.find((v) => v.kind === 'layer')!;
    expect(layer.fix).toMatch(/ This import also closes the dependency cycle between src\/domain, src\/infra\/db\.ts: fixing it breaks that cycle too, so keep the cycle's other imports\.$/);
    expect(vs.find((v) => v.kind === 'rule')!.fix).not.toContain('cycle');
  });

  it('answers can-import before code is written', async () => {
    const p = await openProject(example('ts-shop'));
    expect(checkImport(p, 'src/app/new-feature.ts', 'src/domain/order.ts').allowed).toBe(true);
    const bad = checkImport(p, 'src/ui/Cart.tsx', 'src/infra');
    expect(bad.allowed).toBe(false);
    expect(bad.fromPaths).toEqual(['src/ui']);
    expect(bad.violations[0]?.reason).toMatch(/Screens/);
    expect(checkImport(p, 'src/infra/db.ts', 'src/app').wouldCreateCycle).toEqual(['src/infra/db.ts', 'src/app', 'src/infra/db.ts']);
    const siblings = checkImport(p, 'src/infra/mailer.js', 'src/infra/db.ts');
    expect(siblings.allowed).toBe(false);
    expect(siblings.violations[0]?.message).toBe('src/infra/mailer.js (Email.) and src/infra/db.ts (Storage.) are siblings in layer 3 and must not depend on each other');
  });

  it('lists dependents', async () => {
    const p = await openProject(example('ts-shop'));
    const r = dependencies(p, 'src/domain/pricing.ts', 'in')!;
    expect(r.paths.map((m) => m.path).sort()).toEqual(['src/domain/order.ts', 'src/infra/mailer.js', 'src/ui/App.tsx']);
  });
});

describe('the example for placing new code', () => {
  it('has no violations, so that only its responsibilities say where the code belongs', async () => {
    const p = await openProject(example('ts-placement'));
    expect(checkGraph(buildModuleGraph(p), p.config)).toEqual([]);
  });
});

describe('JavaScript example', () => {
  it('resolves .js, .jsx, .mjs and .cjs files with jsconfig.json aliases, require and import()', async () => {
    const p = await openProject(example('js-shop'));
    const edges = p.edges().map((e) => `${e.from} -> ${e.to}`);
    expect(edges.sort()).toEqual([
      'src/app/checkout.js -> src/domain/cart.js',
      'src/app/checkout.js -> src/infra/mailer.mjs', // import()
      'src/domain/cart.js -> src/infra/audit.cjs',
      'src/infra/audit.cjs -> src/domain/money.cjs', // require()
      'src/infra/mailer.mjs -> src/domain/cart.js', // ~/ alias from jsconfig.json
      'src/ui/App.jsx -> src/app/checkout.js',
    ]);
    expect(p.files.has('src/domain/cart.test.js')).toBe(false);
    const vs = checkGraph(buildModuleGraph(p), p.config);
    expect(vs.filter((v) => v.severity === 'error').map((v) => v.from)).toEqual(['src/domain']);
  });
});

describe('Python example', () => {
  it('resolves absolute, relative and from-imports of submodules', async () => {
    const p = await openProject(example('python-shop'));
    const edges = p.edges().map((e) => `${e.from} -> ${e.to}`);
    expect(edges).toContain('src/shop/api/routes.py -> src/shop/services/orders.py');
    expect(edges).toContain('src/shop/api/routes.py -> src/shop/models/order.py');
    expect(edges).toContain('src/shop/db/session.py -> src/shop/models/order.py');
    const vs = checkGraph(buildModuleGraph(p), p.config);
    expect(vs.filter((v) => v.severity === 'error').map((v) => v.from)).toEqual(['src/shop/models']);
  });
});

describe('Go example', () => {
  it('resolves module imports to package folders and is clean', async () => {
    const p = await openProject(example('go-shop'));
    const dsm = buildDsm(p);
    expect(dsm.nodes.map((m) => m.path)).toEqual(['cmd', 'internal']);
    expect(dsm.nodes[1]?.children.map((m) => m.path)).toEqual(['internal/handlers', 'internal/store', 'internal/model']);
    expect(dsm.violations).toEqual([]);
    expect(dsm.stats.externalImports).toBe(2); // net/http twice
  });
});

describe('Java example', () => {
  it('resolves single-type, on-demand, static and nested-type imports through package declarations', async () => {
    const p = await openProject(example('java-shop'));
    const src = 'src/main/java/com/acme/shop';
    const edges = p.edges().map((e) => `${e.from.slice(src.length + 1)} -> ${e.to.slice(src.length + 1)}`);
    expect(edges.sort()).toEqual([
      'model/Order.java -> web/Json.java',
      'service/OrderService.java -> model/Money.java', // import com.acme.shop.model.*
      'service/OrderService.java -> model/Order.java',
      'service/OrderService.java -> store/OrderStore.java',
      'store/OrderStore.java -> model/Money.java', // import static ...Money.ZERO
      'store/OrderStore.java -> model/Order.java',
      'web/OrderController.java -> service/OrderService.java',
      'web/OrderController.java -> service/OrderService.java', // ...OrderService.Receipt, a nested type
    ]);
    expect(p.files.has('src/test/java/com/acme/shop/service/OrderServiceTest.java')).toBe(false);
    const vs = checkGraph(buildModuleGraph(p), p.config);
    expect(vs.filter((v) => v.severity === 'error').map((v) => v.from)).toEqual([`${src}/model`]);
    expect(buildDsm(p).stats.externalImports).toBe(5); // java.util and java.math
  });
});

describe('C# example', () => {
  it('resolves plain, static, alias and nested-namespace usings through namespace declarations', async () => {
    const p = await openProject(example('csharp-shop'));
    const edges = p.edges().map((e) => `${e.from.slice(4)} -> ${e.to.slice(4)}`);
    expect(edges.sort()).toEqual([
      'Shop.Data/OrderRepository.cs -> Shop.Data/Sql/Queries.cs', // namespace Shop { namespace Data.Sql { } }
      'Shop.Data/OrderRepository.cs -> Shop.Domain/Money.cs', // a using inside a namespace block
      'Shop.Data/OrderRepository.cs -> Shop.Domain/Order.cs',
      'Shop.Domain/Order.cs -> Shop.Web/Json.cs', // using Json = Shop.Web.Json
      'Shop.Services/OrderService.cs -> Shop.Data/OrderRepository.cs',
      'Shop.Services/OrderService.cs -> Shop.Domain/Money.cs',
      'Shop.Services/OrderService.cs -> Shop.Domain/Order.cs',
      'Shop.Web/OrdersController.cs -> Shop.Domain/Money.cs', // using static Shop.Domain.Money
      'Shop.Web/OrdersController.cs -> Shop.Services/OrderService.cs',
    ]);
    expect([...p.files.keys()].filter((f) => f.includes('/obj/') || f.startsWith('tests/'))).toEqual([]);
    const vs = checkGraph(buildModuleGraph(p), p.config);
    expect(vs.filter((v) => v.severity === 'error').map((v) => v.from)).toEqual(['src/Shop.Domain']);
    expect(buildDsm(p).stats.externalImports).toBe(2); // System, System.Collections.Generic
  });
});

describe('Rust example', () => {
  it('resolves mod declarations, use trees, crate paths in code and workspace crates', async () => {
    const p = await openProject(example('rust-shop'));
    const edges = p.edges().map((e) => `${e.from.slice(7)} -> ${e.to.slice(7)}`);
    expect(edges.sort()).toEqual([
      'shop/src/api/mod.rs -> shop/src/api/routes.rs', // mod routes;
      'shop/src/api/mod.rs -> shop/src/api/routes.rs', // pub use routes::serve;
      'shop/src/api/routes.rs -> shop/src/domain/mod.rs', // use crate::domain::{order::Order, self};
      'shop/src/api/routes.rs -> shop/src/domain/order.rs',
      'shop/src/api/routes.rs -> shop/src/store/mod.rs',
      'shop/src/domain/mod.rs -> shop/src/domain/order.rs',
      'shop/src/domain/order.rs -> shop/src/api/mod.rs', // crate::api::serve() in code
      'shop/src/domain/order.rs -> shop/src/domain/order/line.rs',
      'shop/src/domain/order.rs -> shop/src/domain/order/line.rs',
      'shop/src/main.rs -> shop/src/api/mod.rs',
      'shop/src/main.rs -> shop/src/domain/mod.rs',
      'shop/src/main.rs -> shop/src/store/mod.rs',
      'shop/src/store/memory.rs -> shop/src/domain/order.rs', // super::super::domain
      'shop/src/store/memory.rs -> shop/src/store/mod.rs', // super::super inside `mod cache { }`
      'shop/src/store/mod.rs -> money/src/lib.rs', // use shop_money::Money (crate shop-money)
      'shop/src/store/mod.rs -> shop/src/domain/order.rs',
      'shop/src/store/mod.rs -> shop/src/store/memory.rs',
    ]); // nothing from the #[cfg(test)] module in order.rs, nor from tests/
    const vs = checkGraph(buildModuleGraph(p), p.config);
    expect(vs.filter((v) => v.severity === 'error').map((v) => v.from)).toEqual(['crates/shop/src/domain']);
    expect(buildDsm(p).stats.externalImports).toBe(1); // std::collections::HashMap
  });
});

describe('PHP example', () => {
  it('resolves use clauses through PSR-4 and namespaces, qualified names in code and includes', async () => {
    const p = await openProject(example('php-shop'));
    const edges = p.edges().map((e) => `${e.from} -> ${e.to}`);
    expect(edges.sort()).toEqual([
      'legacy/report.php -> src/Domain/Money.php', // new \Shop\Domain\Money
      'legacy/report.php -> src/Support/functions.php', // require 'src/Support/functions.php' (from the root)
      'legacy/report.php -> src/Support/functions.php', // \Shop\Support\money_format(), a function
      'lib/Mailer.php -> src/Domain/Money.php',
      'src/Domain/Order.php -> src/Http/Json.php', // \Shop\Http\Json::encode() in code
      'src/Http/OrderController.php -> src/Domain/Order.php',
      'src/Http/OrderController.php -> src/Services/OrderService.php',
      'src/Http/OrderController.php -> src/Support/functions.php', // use function
      'src/Persistence/OrderRepository.php -> config/database.php', // require_once __DIR__ . '/../../config/...'
      'src/Persistence/OrderRepository.php -> src/Domain/Order.php',
      'src/Services/OrderService.php -> lib/Mailer.php', // classmap: found by its namespace declaration
      'src/Services/OrderService.php -> src/Domain/Money.php', // use Shop\Domain\{Order, Money as Cash}
      'src/Services/OrderService.php -> src/Domain/Order.php',
      'src/Services/OrderService.php -> src/Persistence/OrderRepository.php',
    ]);
    expect(p.files.has('tests/OrderServiceTest.php')).toBe(false);
    const vs = checkGraph(buildModuleGraph(p), p.config);
    expect(vs.filter((v) => v.severity === 'error').map((v) => v.from)).toEqual(['src/Domain']);
    expect(buildDsm(p).stats.externalImports).toBe(1); // Psr\Log\LoggerInterface
  });
});

describe('Ruby examples', () => {
  it('resolves require, require_relative and autoload in a plain Ruby gem', async () => {
    const p = await openProject(example('ruby-shop'));
    const edges = p.edges().map((e) => `${e.from} -> ${e.to}`);
    expect(edges.sort()).toEqual([
      'lib/shop.rb -> lib/shop/cart.rb', // require_relative "shop/cart"
      'lib/shop.rb -> lib/shop/receipt.rb', // autoload :Receipt, "shop/receipt"
      'lib/shop/cart.rb -> lib/shop/pricing.rb', // require "shop/pricing", from lib/
      'lib/shop/cart.rb -> lib/shop/pricing.rb', // Shop::Pricing
    ]);
    expect(p.files.has('spec/cart_spec.rb')).toBe(false);
    expect(buildDsm(p).violations).toEqual([]);
    expect(buildDsm(p).stats.externalImports).toBe(1); // require "json"; the JSON constant is not counted
  });

  it('resolves Rails constants by Zeitwerk naming, without a single require', async () => {
    const p = await openProject(example('rails-shop'));
    const edges = p.edges().map((e) => `${e.from} -> ${e.to}`);
    expect(edges.sort()).toEqual([
      'app/controllers/orders_controller.rb -> app/controllers/application_controller.rb',
      'app/controllers/orders_controller.rb -> app/models/order.rb',
      'app/controllers/orders_controller.rb -> app/services/order_service.rb',
      'app/models/billing/invoice.rb -> app/models/application_record.rb', // a superclass, outside Billing::Invoice
      'app/models/billing/invoice.rb -> app/models/billing/line_item.rb', // LineItem inside module Billing
      'app/models/billing/invoice.rb -> app/models/order.rb', // Order::STATUSES
      'app/models/order.rb -> app/controllers/orders_controller.rb',
      'app/models/order.rb -> app/models/application_record.rb',
      'app/models/order.rb -> app/models/concerns/trackable.rb', // concerns are a root of their own
      'app/services/order_service.rb -> app/models/billing/invoice.rb',
      'app/services/order_service.rb -> lib/payments/gateway.rb',
      'config/application.rb -> config/boot.rb',
    ]);
    const vs = checkGraph(buildModuleGraph(p), p.config);
    expect(vs.filter((v) => v.severity === 'error').map((v) => v.from)).toEqual(['app/models']);
    // The model reaching up into a controller closes the loop; the downward imports may stay.
    const cycle = vs.find((v) => v.kind === 'cycle')!;
    expect(cycle.message).toBe('dependency cycle between app/controllers (HTTP requests and responses.), app/models (Records and their business rules.), app/services (Use cases that span several models.), caused by the layer violation app/models → app/controllers: fixing that breaks it');
    expect(cycle.loop).toEqual(['app/models', 'app/controllers', 'app/models']);
    expect(cycle.breakAt?.map((b) => b.edges.map(formatEdge))).toEqual([['app/models/order.rb:8 -> app/controllers/orders_controller.rb']]);
    const cells = buildDsm(p).cells;
    const cell = (from: string, to: string) => cells.find((c) => c.from === from && c.to === to);
    expect(cell('app/models', 'app/controllers')).toMatchObject({ cyclic: true, breaksCycle: true });
    expect(cell('app/services', 'app/models')).toMatchObject({ cyclic: true, loop: ['app/services', 'app/models', 'app/controllers', 'app/services'] });
    expect(cell('app/services', 'app/models')?.breaksCycle).toBeUndefined();
    expect(buildDsm(p).stats.externalImports).toBe(2); // rails/all, bundler/setup; Rails constants are not counted
  });
});

describe('Plumbline itself', () => {
  it('follows its own architecture file', async () => {
    const p = await openProject(repo);
    const dsm = buildDsm(p);
    expect(dsm.violations).toEqual([]);
    expect(orderModules(buildModuleGraph(p), p.config)).toEqual([
      'packages/vscode', 'packages/cli', 'packages/lang-csharp', 'packages/lang-go', 'packages/lang-java', 'packages/lang-php', 'packages/lang-python', 'packages/lang-ruby', 'packages/lang-rust', 'packages/lang-typescript', 'packages/mcp', 'packages/viz', 'packages/core',
    ]);
  });
});

describe('incremental updates', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('re-parses only changed files and keeps the matrix current', async () => {
    dir = tempDir('example');
    cpSync(example('ts-shop'), dir, { recursive: true });
    const p = await openProject(dir);
    const count = (severity: string) => checkGraph(buildModuleGraph(p), p.config).filter((v) => v.severity === severity).length;
    const errors = () => count('error');
    expect(errors()).toBe(2);
    expect(count('warn')).toBe(1); // the cycle

    // Fix the domain -> infra import: layer violation and cycle disappear.
    writeFileSync(join(dir, 'src/domain/order.ts'), "import { price } from './pricing';\nexport class Order { constructor(readonly id: string) { price(1); } }\n");
    let r = await p.update(['src/domain/order.ts']);
    expect(r.parsed).toEqual(['src/domain/order.ts']);
    expect(r.resolved).toBe(1);
    expect(errors()).toBe(1);
    expect(count('warn')).toBe(0);

    // Saving without changes is skipped.
    r = await p.update(['src/domain/order.ts']);
    expect(r.parsed).toEqual([]);

    // A new file that the UI already imports: the dangling import now resolves.
    writeFileSync(join(dir, 'src/ui/Cart.tsx'), "import { saveOrder } from '../infra/db';\nexport const Cart = () => saveOrder;\n");
    r = await p.update(['src/ui/Cart.tsx']);
    expect(r.resolved).toBe(p.files.size);
    expect(errors()).toBe(2);

    // Deleting it removes its edges.
    unlinkSync(join(dir, 'src/ui/Cart.tsx'));
    r = await p.update(['src/ui/Cart.tsx']);
    expect(r.removed).toEqual(['src/ui/Cart.tsx']);
    expect(errors()).toBe(1);

    // Changing the architecture file re-evaluates everything without re-parsing.
    writeFileSync(join(dir, 'architecture.yml'), 'cycles: off\n');
    r = await p.update(['architecture.yml']);
    expect(r.configChanged).toBe(true);
    expect(r.parsed).toEqual([]);
    expect(errors()).toBe(0);
  });
});
