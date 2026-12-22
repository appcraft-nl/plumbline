import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FileParseCache, parseSource, Project, type LanguagePlugin } from '@plumbline/core';
import { defaultPlugins } from '../src/index.js';
import { example, tempDir } from './helpers.js';

describe('FileParseCache', () => {
  const dirs: string[] = [];
  afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  function setup() {
    const dir = tempDir('parse-cache');
    dirs.push(dir);
    const root = join(dir, 'shop');
    cpSync(example('ts-shop'), root, { recursive: true });
    return { root, file: join(dir, 'cache.json') };
  }
  const open = async (root: string, cache: FileParseCache, plugins = defaultPlugins) => {
    const project = await Project.open(root, { plugins, parseCache: cache });
    cache.save();
    return project;
  };
  /** Opens the project, counting calls to the parser even for files without imports. */
  const parsedBy = async (root: string, cache: FileParseCache) => {
    let count = 0;
    const plugins = defaultPlugins.map((p): LanguagePlugin => ({
      ...p,
      grammarPath(extension) {
        count++;
        return p.grammarPath(extension);
      },
    }));
    const project = await open(root, cache, plugins);
    return { project, count };
  };

  it('answers a second scan from the cache, with the same edges', async () => {
    const { root, file } = setup();
    writeFileSync(join(root, 'src/app/reexports.ts'), "export { price } from '../domain/pricing';");
    writeFileSync(join(root, 'src/app/facts.ts'), [
      "import { price } from '../domain/pricing';",
      'export type T = number;',
      'export const wrap = (n: number) => price(n);',
      'export const value: T = wrap(1);',
    ].join('\n'));
    const first = await open(root, FileParseCache.load(file, 'build-1'));
    const { project, count } = await parsedBy(root, FileParseCache.load(file, 'build-1'));
    expect(count).toBe(0);
    expect(project.edges()).toEqual(first.edges());
    expect(project.files.get('src/app/reexports.ts')!.passThrough).toBe(true);
    expect([...project.files]).toEqual([...first.files]);
    expect(project.files.get('src/app/facts.ts')).toMatchObject({
      declares: [], types: ['T'], exports: ['T', 'wrap', 'value'], localUses: ['T', 'wrap'],
      imports: [expect.objectContaining({ forwardedAs: [['wrap', 'price']] })],
    });
  });

  it('parses again only a file whose content changed', async () => {
    const { root, file } = setup();
    await open(root, FileParseCache.load(file, 'build-1'));
    writeFileSync(join(root, 'src/ui/App.tsx'), "import { db } from '../infra/db';\nexport const x = db;\n");
    const { project, count } = await parsedBy(root, FileParseCache.load(file, 'build-1'));
    expect(count).toBe(1);
    expect(project.files.get('src/ui/App.tsx')!.edges.map((e) => e.to)).toEqual(['src/infra/db.ts']);
  });

  it('keeps which files only re-export', async () => {
    const { root, file } = setup();
    writeFileSync(join(root, 'src/app/pricing.ts'), "export { formatPrice } from '../domain/pricing';\n");
    await open(root, FileParseCache.load(file, 'build-1'));
    const { project, count } = await parsedBy(root, FileParseCache.load(file, 'build-1'));
    expect(count).toBe(0);
    expect(project.files.get('src/app/pricing.ts')!.passThrough).toBe(true);
    expect(project.files.get('src/app/checkout.ts')!.passThrough).toBe(false);
  });

  it('keeps imported and exported names', async () => {
    const { root, file } = setup();
    const first = await open(root, FileParseCache.load(file, 'build-1'));
    const { project, count } = await parsedBy(root, FileParseCache.load(file, 'build-1'));
    expect(count).toBe(0);
    expect(project.files.get('src/domain/pricing.ts')!.exports).toEqual(['price', 'formatPrice']);
    expect(project.files.get('src/ui/App.tsx')!.edges.map((e) => e.names)).toEqual([['checkout'], ['formatPrice']]);
    expect([...project.files.values()]).toEqual([...first.files.values()]);
  });

  it('prunes deleted files and resolves added files and changed configuration', async () => {
    const { root, file } = setup();
    writeFileSync(join(root, 'src/app/alias.ts'), "import { x } from 'alias'; export const y = x;");
    await open(root, FileParseCache.load(file, 'build-1'));
    rmSync(join(root, 'src/ui/App.tsx'));
    writeFileSync(join(root, 'src/domain/new.ts'), 'export const x = 1;');
    writeFileSync(join(root, 'tsconfig.json'), JSON.stringify({ compilerOptions: { paths: { alias: ['src/domain/new'] } } }));
    const { project, count } = await parsedBy(root, FileParseCache.load(file, 'build-1'));
    expect(count).toBe(1);
    expect(project.files.get('src/app/alias.ts')!.edges.map(e => e.to)).toEqual(['src/domain/new.ts']);
    expect(project.files.get('src/domain/new.ts')!.exports).toEqual(['x']);
    expect(JSON.parse(readFileSync(file, 'utf8')).files['src/ui/App.tsx']).toBeUndefined();
    const cold = await Project.open(root, { plugins: defaultPlugins });
    expect([...project.files]).toEqual([...cold.files]);
  });

  it.each(['java-shop', 'csharp-shop', 'ruby-shop', 'rust-shop', 'python-shop', 'go-shop', 'php-shop', 'js-shop', 'rails-shop'])(
    'preserves all files and import order across cached scans of %s', async (name) => {
      const dir = tempDir('parse-cache-fixture');
      dirs.push(dir);
      const root = example(name);
      const file = join(dir, 'cache.json');
      const first = await open(root, FileParseCache.load(file, 'build-1'));
      const { project, count } = await parsedBy(root, FileParseCache.load(file, 'build-1'));
      expect(count).toBe(0);
      expect([...project.files]).toEqual([...first.files]);
    },
  );

  it('accepts explicit defaults from custom cache callers', () => {
    const { file } = setup();
    const cache = FileParseCache.load(file, 'build-1');
    cache.set('a.ts', 'hash', { imports: [], declares: [], exports: [], types: [], localUses: [], passThrough: false });
    cache.save();
    expect(FileParseCache.load(file, 'build-1').get('a.ts', 'hash')).toEqual({ imports: [], declares: [] });
  });

  it('ignores malformed entries while keeping valid ones', () => {
    const { file } = setup();
    const cache = FileParseCache.load(file, 'build-1');
    cache.set('a.ts', 'hash', { imports: [], declares: [] });
    cache.save();
    const data = JSON.parse(readFileSync(file, 'utf8'));
    data.files['bad.ts'] = { hash: 'hash', parsed: { imports: null, declares: [] } };
    writeFileSync(file, JSON.stringify(data));
    const loaded = FileParseCache.load(file, 'build-1');
    expect(loaded.get('bad.ts', 'hash')).toBeUndefined();
    expect(loaded.get('a.ts', 'hash')).toEqual({ imports: [], declares: [] });
    expect(loaded.get('a.ts', 'changed')).toBeUndefined();
  });

  it('starts over for another build', async () => {
    const { root, file } = setup();
    await open(root, FileParseCache.load(file, 'build-1'));
    const { count } = await parsedBy(root, FileParseCache.load(file, 'build-2'));
    expect(count).toBeGreaterThan(0);
  });

  it('starts over for a cache written in an older format', async () => {
    const { root, file } = setup();
    await open(root, FileParseCache.load(file, 'build-1'));
    const data = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...data, version: 5 }));
    const { count } = await parsedBy(root, FileParseCache.load(file, 'build-1'));
    expect(count).toBeGreaterThan(0);
  });

  it('treats an unreadable cache file as empty', async () => {
    const { root, file } = setup();
    writeFileSync(file, '{not json');
    const { count } = await parsedBy(root, FileParseCache.load(file, 'build-1'));
    expect(count).toBeGreaterThan(0);
  });
});

describe('plugin file metadata', () => {
  const { fileFacts: _facts, exports: _exports, types: _types, localUses: _uses, passThrough: _pass, ...base } = defaultPlugins[0]!;
  const legacy = {
    exports: () => ['legacy'], types: () => ['legacy'], localUses: () => ['legacy'], passThrough: () => true,
  };
  const expected = { imports: [], declares: [], exports: ['legacy'], types: ['legacy'], localUses: ['legacy'], passThrough: true };
  it('supports legacy-only and metadata-free plugins', async () => {
    expect(await parseSource({ ...base, ...legacy }, '.ts', '')).toEqual(expected);
    expect(await parseSource(base, '.ts', '')).toEqual({ imports: [], declares: [] });
  });

  it.each([false, true])('calls the unified hook once and gives it precedence (legacy: %s)', async (withLegacy) => {
    let calls = 0;
    let legacyCalls = 0;
    const plugin = {
      ...base, ...(withLegacy ? { ...legacy, exports: () => (legacyCalls++, ['legacy']) } : {}),
      fileFacts() {
        calls++;
        return { exports: ['unified'], types: [], localUses: [], passThrough: false };
      },
    };
    expect(await parseSource(plugin, '.ts', '')).toEqual({ imports: [], declares: [], exports: ['unified'] });
    expect(calls).toBe(1);
    expect(legacyCalls).toBe(0);
  });
});

describe('built-in TypeScript metadata', () => {
  it('uses the unified hook for related export facts', async () => {
    const plugin = defaultPlugins[0]!;
    expect(plugin.fileFacts).toBeTypeOf('function');
    expect(plugin.exports).toBeUndefined();
    const parsed = await parseSource(plugin, '.ts', [
      "import { x } from './x';",
      'export interface M {}',
      'export const M = 1;',
      'type T = number;',
      'export { T as Alias, x as imported };',
      'export const own: T = M;',
      'export default own;',
    ].join('\n'));
    expect(parsed.exports).toEqual(['M', 'Alias', 'own', 'default']);
    expect(parsed.types).toEqual(['Alias']);
    expect(parsed.localUses).toEqual(['M', 'Alias']);
  });
});
