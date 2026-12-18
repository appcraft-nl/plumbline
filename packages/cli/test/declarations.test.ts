import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { defaultToImports, FileParseCache, Project, type LanguagePlugin } from '@plumbline/core';
import { go } from '@plumbline/lang-go';
import { tempDir } from './helpers.js';

/** A stand-in for Java or C#: imports name a package, and files say which package they belong to. */
function packagePlugin(dir: string): LanguagePlugin {
  const query = join(dir, 'packages.scm');
  writeFileSync(query, '(import_spec path: (_) @import.source)\n(package_clause (package_identifier) @declares.name)\n');
  return { ...go, id: 'packages', configFiles: [], importsQueryFiles: () => [query], resolve: (ref, _from, ctx) => [...ctx.declaredBy(ref.specifier)] };
}

describe('declarations', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function setup() {
    dir = tempDir('declares');
    const root = join(dir, 'app');
    mkdirSync(root);
    writeFileSync(join(root, 'a.go'), 'package alpha\nimport "beta"\n');
    writeFileSync(join(root, 'b.go'), 'package beta\n');
    writeFileSync(join(root, 'c.go'), 'package gamma\n');
    return { root, plugins: [packagePlugin(dir)] };
  }
  const targets = (p: Project) => p.files.get('a.go')!.edges.map((e) => e.to);

  it('resolves an import to the files that declare its name', async () => {
    const { root, plugins } = setup();
    const p = await Project.open(root, { plugins });
    expect(p.files.get('b.go')!.declares).toEqual(['beta']);
    expect(targets(p)).toEqual(['b.go']);
  });

  it('re-resolves other files when a file changes what it declares', async () => {
    const { root, plugins } = setup();
    const p = await Project.open(root, { plugins });
    writeFileSync(join(root, 'b.go'), 'package gamma\n');
    writeFileSync(join(root, 'c.go'), 'package beta\n');
    const r = await p.update(['b.go', 'c.go']);
    expect(r.resolved).toBe(3);
    expect(targets(p)).toEqual(['c.go']);
  });

  it('keeps declarations in the parse cache', async () => {
    const { root, plugins } = setup();
    const file = join(dir, 'cache.json');
    const cache = FileParseCache.load(file, 'build-1');
    await Project.open(root, { plugins, parseCache: cache });
    cache.save();
    let count = 0;
    const counting = plugins.map((pl): LanguagePlugin => ({ ...pl, toImports: (m) => (count++, defaultToImports(m)) }));
    const p = await Project.open(root, { plugins: counting, parseCache: FileParseCache.load(file, 'build-1') });
    expect(count).toBe(0);
    expect(targets(p)).toEqual(['b.go']);
  });
});
