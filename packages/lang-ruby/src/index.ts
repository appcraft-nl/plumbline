import { createRequire } from 'node:module';
import { posix } from 'node:path';
import type { ImportRef, LanguagePlugin, ResolveContext } from '@plumbline/core';

const require = createRequire(import.meta.url);
type Node = Parameters<NonNullable<LanguagePlugin['declaredName']>>[0];

const CONSTANT = /^(::)?[A-Z]\w*(::[A-Z]\w*)*$/;

/** Zeitwerk's file name for a constant: `HTMLParser` → `html_parser`. */
const underscore = (name: string) =>
  name.replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').replace(/([a-z\d])([A-Z])/g, '$1_$2').toLowerCase();

interface Roots {
  /** Folders whose files are named after the constants they define: each `app/*` folder, its concerns, and `lib`. */
  autoload: string[];
  /** Folders `require 'x'` searches: every `lib`, then the project root. */
  load: string[];
}

const rootsCache = new WeakMap<ReadonlySet<string>, Roots>();

/** Roots for one version of the file set, so a new `app/*` folder counts without a config change. */
function roots(files: ReadonlySet<string>): Roots {
  let r = rootsCache.get(files);
  if (r) return r;
  const autoload = new Set<string>();
  const load = new Set<string>();
  for (const f of files) {
    if (!f.endsWith('.rb')) continue;
    const parts = f.split('/');
    for (let i = 0; i < parts.length - 1; i++) {
      if (parts[i] === 'lib') {
        const lib = parts.slice(0, i + 1).join('/');
        autoload.add(lib);
        load.add(lib);
      } else if (parts[i] === 'app' && i + 2 < parts.length) {
        autoload.add(parts.slice(0, i + 2).join('/'));
        if (parts[i + 2] === 'concerns' && i + 3 < parts.length) autoload.add(parts.slice(0, i + 3).join('/'));
      }
    }
  }
  r = { autoload: [...autoload].sort(), load: [...[...load].sort(), '.'] };
  rootsCache.set(files, r);
  return r;
}

/**
 * The classes and modules around a constant, outermost first: `module A; class B; C` → [A, B]. A superclass
 * (`class B < C`) is looked up outside its class.
 */
function nesting(node: Node): string[] {
  const out: string[] = [];
  let child = node;
  for (let n = node.parent; n; child = n, n = n.parent) {
    if (n.type !== 'class' && n.type !== 'module') continue;
    if (n.childForFieldName('superclass')?.id === child.id) continue;
    const name = n.childForFieldName('name')?.text.replace(/^::/, '');
    if (name) out.unshift(...name.split('::'));
  }
  return out;
}

function constantFile(ref: ImportRef, files: ReadonlySet<string>): string | undefined {
  const parts = ref.specifier.split('::');
  const scope = ref.scope ?? [];
  const { autoload } = roots(files);
  // Innermost namespace first, as Ruby looks constants up; then the longest part of the name that is a file
  // (`Order::STATUSES` is defined in order.rb), never shorter than the name as written.
  for (let s = scope.length; s >= 0; s--) {
    const full = [...scope.slice(0, s), ...parts];
    for (let k = full.length; k > s; k--) {
      const rel = `${full.slice(0, k).map(underscore).join('/')}.rb`;
      for (const root of autoload) {
        const file = posix.join(root, rel);
        if (files.has(file)) return file;
      }
    }
  }
  return undefined;
}

export const ruby: LanguagePlugin = {
  id: 'ruby',
  testPatterns: ['**/spec/**', '**/test/**', '**/tests/**', '**/*_spec.rb', '**/*_test.rb'],
  extensions: ['.rb', '.rake'],
  distinctImports: true,
  grammarPath: () => require.resolve('tree-sitter-ruby/tree-sitter-ruby.wasm'),
  importsQueryFiles: () => [require.resolve('../queries/imports.scm')],
  toImports(match) {
    const call = match.captures.find((c) => c.name === 'import.call')?.node;
    if (call) {
      const method = match.captures.find((c) => c.name === 'import.method')!.node.text;
      const args = call.childForFieldName('arguments')?.namedChildren ?? [];
      // `autoload :Name, 'path'` has the path second; the path must be a plain string, not interpolated.
      const arg = args[method === 'autoload' ? 1 : 0];
      const content = arg?.type === 'string' && arg.namedChildren.length === 1 ? arg.namedChildren[0] : undefined;
      if (content?.type !== 'string_content') return [];
      const path = method === 'require_relative' && !content.text.startsWith('.') ? `./${content.text}` : content.text;
      return [{ specifier: path, line: call.startPosition.row + 1 }];
    }
    const node = match.captures[0]!.node;
    // Only whole constants (the outermost `A::B`), not the ones a class or module statement defines.
    const parent = node.parent;
    if (parent?.type === 'scope_resolution') return [];
    if ((parent?.type === 'class' || parent?.type === 'module') && parent.childForFieldName('name')?.id === node.id) return [];
    const text = node.text.replace(/\s+/g, '');
    if (!CONSTANT.test(text)) return [];
    const absolute = text.startsWith('::');
    return [{
      specifier: absolute ? text.slice(2) : text,
      line: node.startPosition.row + 1,
      reference: true,
      scope: absolute ? [] : nesting(node),
    }];
  },
  resolve(ref: ImportRef, fromFile: string, ctx: ResolveContext): string[] {
    if (ref.reference) {
      const file = constantFile(ref, ctx.files);
      return file ? [file] : [];
    }
    const name = /\.(rb|rake)$/.test(ref.specifier) ? ref.specifier : `${ref.specifier}.rb`;
    const dirs = ref.specifier.startsWith('.') ? [posix.dirname(fromFile)] : roots(ctx.files).load;
    for (const dir of dirs) {
      const file = posix.join(dir, name);
      if (ctx.files.has(file)) return [file];
    }
    return [];
  },
};

export default ruby;
