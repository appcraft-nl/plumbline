import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultToImports, FileParseCache, Project, type LanguagePlugin } from '@plumbline/core';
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
  /** Opens the project, counting import matches tree-sitter finds: 0 when no file was parsed. */
  const parsedBy = async (root: string, cache: FileParseCache) => {
    let count = 0;
    const plugins = defaultPlugins.map((p): LanguagePlugin => ({
      ...p,
      toImports(match, node) {
        count++;
        return (p.toImports ?? defaultToImports)(match, node);
      },
    }));
    const project = await open(root, cache, plugins);
    return { project, count };
  };

  it('answers a second scan from the cache, with the same edges', async () => {
    const { root, file } = setup();
    const first = await open(root, FileParseCache.load(file, 'build-1'));
    const { project, count } = await parsedBy(root, FileParseCache.load(file, 'build-1'));
    expect(count).toBe(0);
    expect(project.edges()).toEqual(first.edges());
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

  it('starts over for another build', async () => {
    const { root, file } = setup();
    await open(root, FileParseCache.load(file, 'build-1'));
    const { count } = await parsedBy(root, FileParseCache.load(file, 'build-2'));
    expect(count).toBeGreaterThan(0);
  });

  it('starts over for a cache written in an older format', async () => {
    const { root, file } = setup();
    await open(root, FileParseCache.load(file, 'build-1'));
    const { version: _, ...unversioned } = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify(unversioned)); // what a cache from before the version field looks like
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
