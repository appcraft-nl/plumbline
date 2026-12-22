// What Plumbline knows about each name that crosses a dependency, to choose a fix from: whether it is a type or a
// value, which files use it, what its own file imports, and whether that file reaches I/O.
import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { buildModuleGraph, nameSignals, type Edge } from '@plumbline/core';
import { openProject } from '../src/index.js';
import { tempDir, writeProjectFiles } from './helpers.js';

const ARCHITECTURE = `
layers:
  - path: src/app
    responsibility: Use cases.
  - path: src/infra
    responsibility: Adapters.
  - path: src/domain
    responsibility: Business rules.
`;

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function project(files: Record<string, string>, architecture = ARCHITECTURE) {
  dir = tempDir('signals');
  writeProjectFiles(dir, { 'architecture.yml': architecture, ...files });
  return openProject(dir);
}

/** The signals for what `from` imports from `to` (paths). */
async function signalsOf(files: Record<string, string>, from: string, to: string, architecture?: string) {
  const p = await project(files, architecture);
  const graph = buildModuleGraph(p);
  const edges: Edge[] = [...(graph.deps.get(from)?.get(to) ?? []), ...(graph.forwarded?.get(from)?.get(to) ?? [])];
  return nameSignals(graph, p.config, edges);
}

describe('type-only imports', () => {
  it('make edges, and record which of their names are types', async () => {
    const p = await project({
      'src/domain/order.ts': 'export interface Order { id: string }\nexport type Id = string;\nexport const make = () => 1;\n',
      'src/app/a.ts': "import type { Order } from '../domain/order';\nimport { type Id, make } from '../domain/order';\n",
    });
    const f = p.files.get('src/app/a.ts')!;
    expect(f.edges.map((e) => e.to)).toEqual(['src/domain/order.ts', 'src/domain/order.ts']);
    expect(f.edges.map((e) => e.types)).toEqual([['Order'], ['Id']]);
  });

  it('record types re-exported with export type', async () => {
    const p = await project({
      'src/domain/order.ts': 'export interface Order { id: string }\n',
      'src/app/index.ts': "export type { Order } from '../domain/order';\n",
    });
    expect(p.files.get('src/app/index.ts')!.edges[0]!.types).toEqual(['Order']);
  });
});

describe('a file', () => {
  it('records which of its exports are only types', async () => {
    const p = await project({
      'src/domain/kinds.ts': [
        'export interface I {}', 'export type T = number;', 'export class C {}', 'export enum E { X }',
        'export const v = 1;', 'export function f() {}', 'export declare class D {}',
      ].join('\n') + '\n',
    });
    expect(p.files.get('src/domain/kinds.ts')!.types).toEqual(['I', 'T']);
  });

  it('records which of its exports it uses itself', async () => {
    const p = await project({
      'src/domain/pricing.ts': [
        'export const price = (n: number) => n * 1.21;',
        'export const formatPrice = (n: number) => `€${price(n)}`;',
        'export type Money = number;',
        'export const zero: Money = 0;',
        'export const unused = 1;',
        'const local = 2;',
        'export { local };',
      ].join('\n') + '\n',
    });
    expect(p.files.get('src/domain/pricing.ts')!.localUses).toEqual(['price', 'Money']);
  });
});

describe('name signals', () => {
  it('tell types from values, by declaration and by type-only import', async () => {
    const s = await signalsOf({
      'src/app/model.ts': 'export interface Order { id: string }\nexport class Cart {}\nexport const make = () => 1;\n',
      'src/domain/use.ts': "import { Order, make } from '../app/model';\nimport type { Cart } from '../app/model';\n",
    }, 'src/domain', 'src/app');
    expect(s.map(({ name, kind }) => [name, kind])).toEqual([['Order', 'type'], ['make', 'value'], ['Cart', 'type']]);
    expect(s.find((n) => n.name === 'Cart')).toMatchObject({ declaredAs: 'value', typeOnly: true });
  });

  it('name the files that use a name, through re-exports and namespace imports, and whether its own file does', async () => {
    const s = await signalsOf({
      'src/app/pricing.ts': 'export const price = (n: number) => n;\nexport const total = (n: number) => price(n);\n',
      'src/app/index.ts': "export { price } from './pricing';\n",
      'src/app/screen.ts': "import * as pricing from './pricing';\nexport const x = pricing.price(1);\n",
      'src/infra/report.ts': "import { price } from '../app';\nexport const y = price(2);\n",
      'src/domain/order.ts': "import { price } from '../app/pricing';\nexport const z = price(3);\n",
    }, 'src/domain', 'src/app');
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ name: 'price', file: 'src/app/pricing.ts', usedInFile: true });
    expect(s[0]!.users).toEqual(['src/app/screen.ts', 'src/domain/order.ts', 'src/infra/report.ts']);
  });

  it('list what the file that declares a name imports', async () => {
    const s = await signalsOf({
      'src/app/rates.ts': 'export const rate = 2;\n',
      'src/domain/money.ts': 'export const round = (n: number) => n;\n',
      'src/app/pricing.ts': "import { rate } from './rates';\nimport { round } from '../domain/money';\nimport { z } from 'zod';\n"
        + 'export const price = (n: number) => round(n * rate);\n',
      'src/domain/order.ts': "import { price } from '../app/pricing';\n",
    }, 'src/domain', 'src/app');
    expect(s[0]!.imports).toEqual(['src/app/rates.ts', 'src/domain/money.ts']);
  });

  it('use the whole file as the unit when the imports do not name what they use', async () => {
    const s = await signalsOf({
      'src/app/pricing.ts': 'export const price = 1;\n',
      'src/domain/order.ts': "import * as pricing from '../app/pricing';\nconsole.log(pricing);\n",
    }, 'src/domain', 'src/app');
    expect(s.map(({ name, file, kind }) => [name, file, kind])).toEqual([['*', 'src/app/pricing.ts', 'value']]);
  });
});

describe('reaching I/O', () => {
  const files = (db: string) => ({
    'src/app/db.ts': db,
    'src/app/audit.ts': "import { write } from './db';\nexport const audit = (m: string) => write(m);\n",
    'src/app/log.ts': "import { audit } from './audit';\nexport const log = (m: string) => audit(m);\n",
    'src/domain/order.ts': "import { audit } from '../app/audit';\nimport { log } from '../app/log';\nimport { write } from '../app/db';\n",
  });

  it('is found through a Node built-in, within two imports', async () => {
    const s = await signalsOf(files("import { appendFileSync } from 'node:fs';\nexport const write = (m: string) => appendFileSync('a', m);\n"), 'src/domain', 'src/app');
    const io = Object.fromEntries(s.map((n) => [n.name, n.io]));
    expect(io.write).toEqual({ what: 'node:fs', through: ['src/app/db.ts'] });
    expect(io.audit).toEqual({ what: 'node:fs', through: ['src/app/audit.ts', 'src/app/db.ts'] });
    expect(io.log).toEqual({ what: 'node:fs', through: ['src/app/log.ts', 'src/app/audit.ts', 'src/app/db.ts'] });
  });

  it('is not found further away, or for packages that do no I/O', async () => {
    const s = await signalsOf({
      ...files("import { z } from 'zod';\nimport { appendFileSync } from './fs';\nexport const write = (m: string) => appendFileSync(m);\n"),
      'src/app/fs.ts': "import { appendFileSync } from 'fs';\nexport { appendFileSync };\n",
    }, 'src/domain', 'src/app');
    const io = Object.fromEntries(s.map((n) => [n.name, n.io?.through.length]));
    expect(io).toEqual({ write: 2, audit: 3, log: undefined });
  });

  it('counts common I/O packages and those the architecture file adds', async () => {
    const db = "import { Pool } from 'pg';\nimport { send } from '@acme/queue/client';\nexport const write = (m: string) => new Pool();\n";
    const plain = await signalsOf(files(db), 'src/domain', 'src/app');
    expect(plain.find((n) => n.name === 'write')!.io).toEqual({ what: 'pg', through: ['src/app/db.ts'] });
    const configured = await signalsOf(files("import { send } from '@acme/queue/client';\nexport const write = send;\n"), 'src/domain', 'src/app',
      `${ARCHITECTURE}io: ['@acme/*']\n`);
    expect(configured.find((n) => n.name === 'write')!.io).toEqual({ what: '@acme/queue/client', through: ['src/app/db.ts'] });
  });

  it('is assumed for files in an infra-like path, as weaker evidence', async () => {
    const s = await signalsOf({
      'src/infra/mailer.ts': 'export const send = (m: string) => m;\n',
      'src/domain/order.ts': "import { send } from '../infra/mailer';\n",
    }, 'src/domain', 'src/infra');
    expect(s[0]!.io).toEqual({ what: 'src/infra', through: ['src/infra/mailer.ts'], byPath: true });
  });

  it('is found through a global that does I/O, in the file itself or one it imports', async () => {
    const s = await signalsOf({
      'src/app/http.ts': 'export const get = (url: string) => fetch(url);\n',
      'src/app/rates.ts': "import { get } from './http';\nexport const rate = (c: string) => get(c);\n",
      'src/app/draft.ts': "export const save = (d: string) => window.localStorage.setItem('d', d);\n",
      'src/domain/order.ts': "import { get } from '../app/http';\nimport { rate } from '../app/rates';\nimport { save } from '../app/draft';\n",
    }, 'src/domain', 'src/app');
    expect(Object.fromEntries(s.map((n) => [n.name, n.io]))).toEqual({
      get: { what: 'fetch', through: ['src/app/http.ts'], global: true },
      rate: { what: 'fetch', through: ['src/app/rates.ts', 'src/app/http.ts'], global: true },
      save: { what: 'localStorage', through: ['src/app/draft.ts'], global: true },
    });
  });
});

describe('the globals that do I/O a file uses', () => {
  const globalsOf = async (source: string) => (await project({ 'src/app/a.ts': source })).files.get('src/app/a.ts')!.ioGlobals;

  it.each([
    ['called', 'export const f = () => fetch("/");\n', ['fetch']],
    ['constructed', 'export const s = new WebSocket("wss://x");\n', ['WebSocket']],
    ['read from the global object', 'export const f = () => globalThis.fetch("/");\n', ['fetch']],
    ['passed on', 'export const c = (make: (o: object) => void) => make({ fetch });\n', ['fetch']],
    ['used beside a function that binds the name', 'export const a = (fetch: () => void) => fetch();\nexport const b = () => fetch("/");\n', ['fetch']],
  ])('are found when %s', async (_, source, expected) => {
    expect(await globalsOf(source)).toEqual(expected);
  });

  it.each([
    ['a parameter', 'export const f = (fetch: (u: string) => void) => fetch("/");\n'],
    ['a parameter without parentheses', 'export const f = fetch => fetch("/");\n'],
    ['a destructured parameter', 'export function f({ fetch }: { fetch: () => void }) { fetch(); }\n'],
    ['a variable of an enclosing block', 'export function f() { const fetch = () => 1; return () => fetch(); }\n'],
    ['a function of the file', 'function fetch() { return 1; }\nexport const f = () => fetch();\n'],
    ['an import', "import { fetch } from './b';\nexport const f = () => fetch();\n"],
    ['a member of something else', 'export const f = (repo: { fetch(): void }) => repo.fetch();\n'],
    ['only a type', 'export type F = typeof fetch;\nexport const f = (get: typeof fetch) => get("/");\n'],
  ])('do not include %s', async (_, source) => {
    expect(await globalsOf(source)).toEqual([]);
  });
});

describe('a language whose plugin reports only imports', () => {
  it('is marked, since uses in the file itself and built-ins that do I/O are not seen', async () => {
    const python = await signalsOf({
      'src/app/text.py': 'def slugify(s):\n    return s.lower()\n\ndef title(s):\n    return slugify(s).title()\n',
      'src/domain/record.py': 'from src.app.text import slugify\n',
    }, 'src/domain', 'src/app');
    expect(python).toMatchObject([{ name: 'slugify', usedInFile: false, importsOnly: true }]);
    rmSync(dir, { recursive: true, force: true });
    const typescript = await signalsOf({
      'src/app/text.ts': 'export const slugify = (s: string) => s;\n',
      'src/domain/record.ts': "import { slugify } from '../app/text';\n",
    }, 'src/domain', 'src/app');
    expect(typescript[0]).not.toHaveProperty('importsOnly');
  });
});
