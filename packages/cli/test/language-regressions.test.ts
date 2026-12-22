import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { openProject } from '../src/index.js';
import { tempDir, writeProjectFiles } from './helpers.js';

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function project(files: Record<string, string>) {
  dir = tempDir('language-regressions');
  writeProjectFiles(dir, { 'architecture.yml': '{}', ...files });
  return openProject(dir);
}

describe('TypeScript resolution', () => {
  it('uses the importing package config and inherited aliases', async () => {
    const p = await project({
      'tsconfig.json': '{"compilerOptions":{"paths":{"@local/*":["wrong/*"]}}}',
      'configs/base.json': '{"compilerOptions":{"paths":{"@local/*":["../shared/*"]}}}',
      'packages/app/tsconfig.json': '{"extends":"../../configs/base.json"}',
      'packages/app/src/app.ts': "import '@local/value';",
      'shared/value.ts': 'export const value = 1;',
      'wrong/value.ts': 'export const value = 2;',
    });
    const targets = () => p.files.get('packages/app/src/app.ts')!.edges.map(e => e.to);
    expect(targets()).toEqual(['shared/value.ts']);

    writeProjectFiles(dir, { 'configs/base.json': '{"compilerOptions":{"paths":{"@local/*":["../wrong/*"]}}}' });
    await p.update(['configs/base.json']);
    expect(targets()).toEqual(['wrong/value.ts']);
  });

  it('prefers exact paths and the longest wildcard prefix', async () => {
    const p = await project({
      'tsconfig.json': '{"compilerOptions":{"paths":{"*":["fallback/*"],"@internal/*":["special/*"],"@internal/exact":["exact"]}}}',
      'src/app.ts': "import '@internal/a'; import '@internal/exact';",
      'fallback/@internal/a.ts': '', 'fallback/@internal/exact.ts': '',
      'special/a.ts': '', 'special/exact.ts': '', 'exact.ts': '',
    });
    expect(p.files.get('src/app.ts')!.edges.map(e => e.to)).toEqual(['special/a.ts', 'exact.ts']);
  });

  it('uses declared workspace exports and main entry points before guessed indexes', async () => {
    const p = await project({
      'src/app.ts': "import 'workspace'; import 'workspace/private'; import 'workspace/feature/a'; import 'legacy';",
      'packages/ws/package.json': JSON.stringify({
        name: 'workspace',
        exports: { '.': './src/main.ts', './private': './src/internal/private.ts', './feature/*': { import: './dist/internal/*.js' } },
      }),
      'packages/ws/src/index.ts': '', 'packages/ws/src/main.ts': '', 'packages/ws/src/internal/private.ts': '',
      'packages/ws/src/internal/a.ts': '',
      'packages/legacy/package.json': '{"name":"legacy","main":"dist/main.js"}',
      'packages/legacy/src/main.ts': '', 'packages/legacy/src/index.ts': '',
    });
    expect(p.files.get('src/app.ts')!.edges.map(e => e.to)).toEqual([
      'packages/ws/src/main.ts', 'packages/ws/src/internal/private.ts', 'packages/ws/src/internal/a.ts',
      'packages/legacy/src/main.ts',
    ]);
  });
});

describe('TypeScript export metadata', () => {
  it('records forwarding functions under their inline and aliased export names', async () => {
    const p = await project({
      'src/f.ts': 'export const f = (x: number) => x;',
      'src/proxy.ts': "import { f } from './f'; export const proxy = (x: number) => f(x); export { proxy as renamed };",
    });
    expect(p.files.get('src/proxy.ts')!.imports[0]!.forwardedAs).toEqual([['proxy', 'f'], ['renamed', 'f']]);
  });

  it('records nested destructuring export names and defaults', async () => {
    const p = await project({
      'src/exports.ts': 'export const { a, b: { c = 1 }, d: [e, ...f], g = true, ...rest } = helpers;',
    });
    expect(p.files.get('src/exports.ts')!.exports).toEqual(['a', 'c', 'e', 'f', 'g', 'rest']);
  });

  it('does not classify a parameter or a named function shadowing an import as a forwarder', async () => {
    const p = await project({
      'src/f.ts': 'export const f = (x: number) => x;',
      'src/proxy.ts': "import { f } from './f'; export const proxy = (f: any) => f(f); export const recursive = function f(x: any) { return f(x); };",
    });
    expect(p.files.get('src/proxy.ts')!.imports[0]!.forwardedAs ?? []).toEqual([]);
  });
});

describe('Python resolution', () => {
  it('resolves modules and packages defined only by stub files', async () => {
    const p = await project({
      'app.py': 'from types_only import SomeType\nfrom pkg import AnotherType',
      'types_only.pyi': 'class SomeType: ...',
      'pkg/__init__.pyi': 'class AnotherType: ...',
    });
    expect(p.files.get('app.py')!.edges.map(e => e.to)).toEqual(['types_only.pyi', 'pkg/__init__.pyi']);
  });

  it('records initializers of packages entered by absolute and relative submodule imports', async () => {
    const p = await project({
      'src/app.py': 'from pkg import sub\nimport pkg.nested.mod',
      'src/pkg/__init__.py': '', 'src/pkg/sub.py': '',
      'src/pkg/nested/__init__.py': '', 'src/pkg/nested/mod.py': '',
      'src/pkg/other.py': 'from .nested import mod',
    });
    const destination = (file: string) => p.files.get(file)!.edges.map(e => e.to);
    expect(destination('src/app.py')).toEqual(expect.arrayContaining([
      'src/pkg/sub.py', 'src/pkg/nested/mod.py', 'src/pkg/__init__.py', 'src/pkg/nested/__init__.py',
    ]));
    expect(destination('src/pkg/other.py')).toEqual(expect.arrayContaining(['src/pkg/nested/mod.py', 'src/pkg/nested/__init__.py']));
    expect(destination('src/pkg/other.py')).not.toContain('src/pkg/__init__.py');
  });
});
