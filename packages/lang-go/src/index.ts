import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { posix } from 'node:path';
import type { ImportRef, LanguagePlugin, ResolveContext } from '@plumbline/core';

const require = createRequire(import.meta.url);

// Tree-sitter queries ship as .scm files next to dist/.
const query = (name: string) => readFileSync(new URL(`../queries/${name}`, import.meta.url), 'utf8');

interface State {
  /** Module path from go.mod, e.g. github.com/acme/shop. */
  module?: string;
}

const dirIndex = new WeakMap<ReadonlySet<string>, Map<string, string[]>>();

/** Non-test Go files per folder, cached for one version of the file set. */
function filesIn(dir: string, files: ReadonlySet<string>): string[] {
  let index = dirIndex.get(files);
  if (!index) {
    index = new Map();
    for (const f of files) {
      if (!f.endsWith('.go') || f.endsWith('_test.go')) continue;
      const d = posix.dirname(f);
      const list = index.get(d) ?? [];
      list.push(f);
      index.set(d, list);
    }
    dirIndex.set(files, index);
  }
  return index.get(dir) ?? [];
}

export const go: LanguagePlugin = {
  id: 'go',
  extensions: ['.go'],
  configFiles: ['go.mod'],
  grammarPath: () => require.resolve('tree-sitter-go/tree-sitter-go.wasm'),
  importsQuery: () => query('imports.scm'),
  setup(ctx: ResolveContext): State {
    const mod = ctx.readFile('go.mod')?.match(/^\s*module\s+(\S+)/m)?.[1];
    return { module: mod };
  },
  resolve(ref: ImportRef, _fromFile: string, ctx: ResolveContext, raw: unknown): string[] {
    const { module } = raw as State;
    if (!module) return [];
    const spec = ref.specifier;
    if (spec !== module && !spec.startsWith(`${module}/`)) return [];
    const dir = spec === module ? '.' : spec.slice(module.length + 1);
    // A Go import names a package (a folder); it depends on every file in it.
    return filesIn(dir, ctx.files);
  },
};

export default go;
