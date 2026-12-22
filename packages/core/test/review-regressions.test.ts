import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ruby } from '../../lang-ruby/src/index.js';
import { buildModuleGraph, checkImport, chooseFix, FileParseCache, nameOrigin, parseSource, Project, reachesIo, type LanguagePlugin, type ParsedSource } from '../src/index.js';

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));
const temp = () => {
  const root = mkdtempSync(join(tmpdir(), 'plumbline-review-'));
  roots.push(root);
  return root;
};
const put = (root: string, file: string, data: string) => {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};
const ref = (specifier: string, extras = {}) => ({ specifier, line: 1, ...extras });
const source = (imports: ParsedSource['imports'] = [], metadata = {}): ParsedSource => ({ imports, declares: [], ...metadata });
const plugin: LanguagePlugin = {
  id: 'fake', extensions: ['.a'], grammarPath: () => '', importsQueryFiles: () => [],
  resolve: (r, _, ctx) => ctx.files.has(r.specifier) ? [r.specifier] : [...ctx.declaredBy(r.specifier)],
};
const config = ['upper', 'middle', 'lower'].reduce((text, path) => `${text}  - path: ${path}\n    responsibility: The ${path} layer.\n`, 'layers:\n');
async function project(files: Record<string, ParsedSource>, plugins = [plugin], architecture = config) {
  const root = temp();
  put(root, 'architecture.yml', architecture);
  for (const [file, parsed] of Object.entries(files)) put(root, file, JSON.stringify(parsed));
  const p = await Project.open(root, { plugins, parseCache: {
    get: path => JSON.parse(readFileSync(join(root, path), 'utf8')), set() {},
  } });
  return { p, root };
}

describe('project update and language scoping', () => {
  it('updates plugin setup when files are added and removed', async () => {
    const indexed: LanguagePlugin = { ...plugin, setup: ctx => ctx.files, resolve: (r, _, __, state) => (state as Set<string>).has(r.specifier) ? [r.specifier] : [] };
    const { p, root } = await project({ 'lower/use.a': source([ref('upper/new.a')]) }, [indexed]);
    put(root, 'upper/new.a', JSON.stringify(source()));
    await p.update(['upper/new.a']);
    expect(p.edges().map(e => e.to)).toEqual(['upper/new.a']);
    rmSync(join(root, 'upper/new.a'));
    await p.update(['upper/new.a']);
    expect(p.edges()).toEqual([]);
  });

  it('reloads plugin state when an arbitrary configuration read in setup changes', async () => {
    const configured: LanguagePlugin = {
      ...plugin,
      setup: ctx => ctx.readFile('config/base.json'),
      resolve: (_r, _, __, state) => typeof state === 'string' ? [state] : [],
    };
    const { p, root } = await project({ 'lower/use.a': source([ref('alias')]), 'upper/target.a': source() }, [configured]);
    put(root, 'config/base.json', 'upper/target.a');
    await p.update(['config/base.json']);
    expect(p.edges().map(e => e.to)).toEqual(['upper/target.a']);
  });

  it('rescans descendants for directory changes', async () => {
    const { p, root } = await project({ 'lower/use.a': source([ref('upper/sub/old.a')]), 'upper/sub/old.a': source() });
    rmSync(join(root, 'upper/sub'), { recursive: true });
    expect((await p.update(['upper/sub'])).removed).toEqual(['upper/sub/old.a']);
    expect(p.edges()).toEqual([]);
    put(root, 'upper/sub/old.a', JSON.stringify(source()));
    await p.update(['upper/sub']);
    expect(p.edges().map(e => e.to)).toEqual(['upper/sub/old.a']);
  });

  it('scopes declaration lookup to the resolving language', async () => {
    const { p } = await project({
      'lower/use.a': source([ref('shared')]), 'upper/decl.a': source([], { declares: ['shared'] }),
      'upper/decl.b': source([], { declares: ['shared'] }),
    }, [plugin, { ...plugin, id: 'other', extensions: ['.b'] }]);
    expect(p.edges().map(e => e.to)).toEqual(['upper/decl.a']);
  });

  it('retains distinct scoped references with the same spelling', async () => {
    const parsed = await parseSource(ruby, '.rb', 'module Billing\n Invoice\nend\nmodule Shipping\n Invoice\nend');
    expect(parsed.imports.filter(r => r.specifier === 'Invoice').map(r => r.scope)).toEqual([['Billing'], ['Shipping']]);
  });
});

describe('forwarded dependencies', () => {
  const named = (to: string, exported: string, imported = exported) => ref(to, { names: [imported], reexport: true, reexportAs: [[exported, imported]] });
  it('checks a named origin behind a pure barrel and mixed facade', async () => {
    const { p } = await project({
      'upper/origin.a': source([], { exports: ['x'] }),
      'lower/mixed.a': source([named('upper/origin.a', 'x')], { exports: ['own'] }),
      'lower/barrel.a': source([named('lower/mixed.a', 'x')], { passThrough: true }),
      'lower/use.a': source([ref('lower/barrel.a', { names: ['x'] })]),
    });
    expect(buildModuleGraph(p).forwarded?.get('lower')?.get('upper')).toContainEqual(expect.objectContaining({ from: 'lower/use.a', to: 'upper/origin.a', via: ['lower/barrel.a', 'lower/mixed.a'] }));
  });

  it('does not forward default through a wildcard', async () => {
    const { p } = await project({
      'upper/origin.a': source([], { exports: ['default'] }),
      'lower/mixed.a': source([ref('upper/origin.a', { names: ['*'], reexport: true })], { exports: ['own'] }),
    });
    expect(nameOrigin(p, 'lower/mixed.a', 'default')).toBeUndefined();
  });

  it('includes explicitly forwarded defaults in advisories and names in fixes', async () => {
    const { p } = await project({
      'upper/origin.a': source([], { exports: ['x'] }),
      'lower/mixed.a': source([named('upper/origin.a', 'default', 'x')], { exports: ['own'] }),
      'lower/use.a': source(),
    });
    expect(checkImport(p, 'lower/use.a', 'lower/mixed.a').reexports).toEqual([{ name: 'default', file: 'upper/origin.a' }]);
    const v = checkImport(p, 'lower/use.a', 'lower/mixed.a', undefined, ['default']).violations[0]!;
    expect(v.fix).toContain('`x` from upper/origin.a');
    expect(v.edges).toEqual([]);
  });
});

it('rejects invalid optional cached metadata', () => {
  const root = temp();
  const file = join(root, 'cache.json');
  const cache = FileParseCache.load(file, 'build');
  cache.set('a', 'hash', source());
  cache.save();
  const persisted = JSON.parse(readFileSync(file, 'utf8'));
  for (const bad of [{ exports: {} }, { imports: [{ specifier: 'x', line: 1, names: 42 }] }, { passThrough: 'yes' }]) {
    persisted.files.a.parsed = { ...source(), ...bad };
    writeFileSync(file, JSON.stringify(persisted));
    expect(FileParseCache.load(file, 'build').get('a', 'hash')).toBeUndefined();
  }
});

it('does not recommend a shared destination forbidden to another consumer', async () => {
  const { p } = await project({
    'upper/definition.a': source([], { exports: ['x'] }),
    'middle/use.a': source([ref('upper/definition.a', { names: ['x'] })]),
    'lower/use.a': source([ref('upper/definition.a', { names: ['x'] })]),
  });
  const graph = buildModuleGraph(p);
  const choice = chooseFix(graph, p.config, { from: 'middle', to: 'upper', edges: graph.deps.get('middle')!.get('upper')! });
  expect(choice?.target).toBe('lower');
});

it('ignores type-only internal dependencies when tracing I/O', async () => {
  const { p } = await project({
    'lower/use.a': source([ref('upper/db.a', { names: ['T'], types: ['T'] })]),
    'upper/db.a': source([ref('node:fs')], { exports: ['T'], types: ['T'] }),
  });
  expect(reachesIo(p.files, p.config, 'lower/use.a')).toBeUndefined();
});
