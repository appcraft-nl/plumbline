import { createRequire } from 'node:module';
import { posix } from 'node:path';
import type { ImportRef, LanguagePlugin, ResolveContext } from '@plumbline/core';

const require = createRequire(import.meta.url);

interface State {
  /** Folders that act as import roots, e.g. "." and "src". */
  roots: string[];
}

function setup(ctx: ResolveContext): State {
  const roots = new Set<string>(['.']);
  for (const f of ctx.files) {
    const top = f.split('/')[0];
    if (top === 'src' || top === 'lib') roots.add(top);
  }
  return { roots: [...roots] };
}

/** A dotted module path under a folder: `pkg/mod.py` or `pkg/mod/__init__.py`. */
function probe(dir: string, dotted: string, files: ReadonlySet<string>): string | undefined {
  const base = posix.join(dir, ...dotted.split('.').filter(Boolean));
  if (dotted && files.has(`${base}.py`)) return `${base}.py`;
  if (files.has(`${base}/__init__.py`)) return `${base}/__init__.py`;
  // Prefer runtime source over stubs when both are present.
  if (dotted && files.has(`${base}.pyi`)) return `${base}.pyi`;
  if (files.has(`${base}/__init__.pyi`)) return `${base}/__init__.pyi`;
  return undefined;
}

export const python: LanguagePlugin = {
  id: 'python',
  testPatterns: ['**/test_*.py', '**/*_test.py', '**/test/**', '**/tests/**'],
  extensions: ['.py', '.pyi'],
  configFiles: ['pyproject.toml', 'setup.cfg'],
  grammarPath: () => require.resolve('tree-sitter-python/tree-sitter-python.wasm'),
  importsQueryFiles: () => [require.resolve('../queries/imports.scm')],
  toImports(match) {
    const out: ImportRef[] = [];
    for (const c of match.captures) {
      if (c.name === 'import.module') out.push({ specifier: c.node.text, line: c.node.startPosition.row + 1 });
    }
    const from = match.captures.find((c) => c.name === 'import.from');
    const stmt = match.captures.find((c) => c.name === 'import.stmt');
    if (from && stmt) {
      const names = stmt.node
        .childrenForFieldName('name')
        .filter((n): n is NonNullable<typeof n> => n !== null)
        .map((n) => (n.type === 'aliased_import' ? n.childForFieldName('name')?.text ?? '' : n.text))
        .filter(Boolean);
      out.push({ specifier: from.node.text, names, line: stmt.node.startPosition.row + 1 });
    }
    return out;
  },
  setup,
  resolve(ref: ImportRef, fromFile: string, ctx: ResolveContext, raw: unknown): string[] {
    const state = raw as State;
    const spec = ref.specifier.replace(/\s+/g, '');
    const dots = spec.match(/^\.*/)![0].length;
    const rest = spec.slice(dots);
    let dirs: string[];
    if (dots > 0) {
      let dir = posix.dirname(fromFile);
      for (let i = 1; i < dots; i++) dir = posix.dirname(dir);
      dirs = [dir];
    } else {
      dirs = state.roots;
    }
    for (const dir of dirs) {
      const out: string[] = [];
      // `from pkg import sub` may import submodules by name.
      let missing = false;
      for (const name of ref.names ?? []) {
        const sub = probe(dir, rest ? `${rest}.${name}` : name, ctx.files);
        if (sub) out.push(sub);
        else missing = true;
      }
      if (!ref.names?.length || missing) {
        const mod = probe(dir, rest, ctx.files);
        if (mod) out.push(mod);
      }
      if (out.length) {
        const initializers = new Set<string>();
        for (const target of out) {
          let parent = posix.dirname(target);
          const root = dir === '.' ? '' : dir + '/';
          while (parent !== '.' && parent !== dir && parent.startsWith(root)) {
            // The importer's own package ancestors are already initialized when it executes.
            if (!fromFile.startsWith(parent + '/')) {
              const init = probe(parent, '', ctx.files);
              if (init) initializers.add(init);
            }
            parent = posix.dirname(parent);
          }
        }
        return [...new Set([...out, ...initializers])];
      }
    }
    return [];
  },
};

export default python;
