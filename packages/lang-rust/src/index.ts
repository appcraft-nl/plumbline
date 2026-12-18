import { createRequire } from 'node:module';
import { posix } from 'node:path';
import type { ImportRef, LanguagePlugin, ResolveContext } from '@plumbline/core';

const require = createRequire(import.meta.url);
type Node = Parameters<NonNullable<LanguagePlugin['declaredName']>>[0];

/** A Cargo package: its `src` folder and the file `crate::` names. */
interface Crate {
  src: string;
  root: string;
}

interface State {
  /** Crates by name as code writes it (`shop-money` → `shop_money`). */
  byName: Map<string, Crate>;
  /** The crate each source file belongs to, if any. */
  ofFile: Map<string, Crate>;
}

const PATHS = new Set(['scoped_identifier', 'scoped_type_identifier']);

/** `crate::a::B::<T>` → ['crate', 'a', 'B']; a leading `::` gives an empty first segment. */
const segments = (text: string) =>
  text.replace(/\s+/g, '').replace(/<[^<>]*>/g, '').replace(/<[^<>]*>/g, '').split('::').filter((s, i) => s || i === 0);

/** Every path a use tree imports: `a::{b, c::d, self}` → a::b, a::c::d, a. */
function useTree(node: Node, prefix: string[]): string[][] {
  switch (node.type) {
    case 'scoped_use_list': {
      const path = node.childForFieldName('path');
      const list = node.childForFieldName('list');
      const base = path ? [...prefix, ...segments(path.text)] : prefix;
      return list ? useTree(list, base) : [base];
    }
    case 'use_list':
      return node.namedChildren.flatMap((n) => (n ? useTree(n, prefix) : []));
    case 'use_wildcard':
    case 'use_as_clause': {
      const path = node.childForFieldName('path') ?? node.namedChildren[0];
      return path ? useTree(path, prefix) : [prefix];
    }
    case 'self':
      return [prefix.length ? prefix : ['self']];
    default:
      return [[...prefix, ...segments(node.text)]];
  }
}

const isTestModule = (mod: Node) => {
  for (let n = mod.previousNamedSibling; n?.type === 'attribute_item'; n = n.previousNamedSibling) {
    if (/^#\[\s*cfg\s*\(\s*test\s*\)\s*\]$/.test(n.text)) return true;
  }
  return false;
};

/**
 * The inline modules (`mod a { ... }`) around a node, outermost first; undefined when one of them is test-only
 * (`#[cfg(test)]`), whose imports are not part of the build.
 */
function inlineModules(node: Node): string[] | undefined {
  const names: string[] = [];
  for (let n = node.parent; n; n = n.parent) {
    if (n.type !== 'mod_item') continue;
    if (isTestModule(n)) return undefined;
    names.unshift(n.childForFieldName('name')?.text ?? '');
  }
  return names;
}

/** Makes `self::` and `super::` relative to the file rather than to the inline modules the path was written in. */
function fromFile(path: string[], inline: string[]): string[] {
  if (!inline.length) return path;
  if (path[0] === 'self') return ['self', ...inline, ...path.slice(1)];
  if (path[0] !== 'super') return path;
  let up = 0;
  while (path[up] === 'super') up++;
  if (up <= inline.length) return ['self', ...inline.slice(0, inline.length - up), ...path.slice(up)];
  return [...Array<string>(up - inline.length).fill('super'), ...path.slice(up)];
}

function setup(ctx: ResolveContext): State {
  const byName = new Map<string, Crate>();
  const ofFile = new Map<string, Crate>();
  const atDir = new Map<string, Crate | undefined>();
  const crateAt = (dir: string): Crate | undefined => {
    if (atDir.has(dir)) return atDir.get(dir);
    let crate: Crate | undefined;
    const manifest = ctx.readFile(posix.join(dir, 'Cargo.toml'));
    const name = manifest?.split(/^\s*\[/m).find((s) => s.startsWith('package]'))?.match(/^\s*name\s*=\s*"([^"]+)"/m)?.[1];
    if (name) {
      const src = posix.join(dir, 'src');
      const lib = posix.join(src, 'lib.rs');
      crate = { src, root: ctx.files.has(lib) ? lib : posix.join(src, 'main.rs') };
      byName.set(name.replace(/-/g, '_'), crate);
    } else if (dir !== '.') {
      crate = crateAt(posix.dirname(dir));
    }
    atDir.set(dir, crate);
    return crate;
  };
  for (const f of ctx.files) {
    if (!f.endsWith('.rs')) continue;
    const crate = crateAt(posix.dirname(f));
    if (crate && f.startsWith(`${crate.src}/`)) ofFile.set(f, crate);
  }
  return { byName, ofFile };
}

/** The module path of a file in its crate: src/lib.rs → [], src/a/mod.rs → [a], src/a/b.rs → [a, b]. */
function modulePath(file: string, crate: Crate): string[] {
  const rel = file.slice(crate.src.length + 1).replace(/\.rs$/, '');
  if (rel === 'lib' || rel === 'main' || rel.startsWith('bin/')) return [];
  const parts = rel.split('/');
  return parts.at(-1) === 'mod' ? parts.slice(0, -1) : parts;
}

/** The file of the longest module along a path that exists, looking no shorter than `min` segments. */
function moduleFile(crate: Crate, path: string[], min: number, fromFile: string, ctx: ResolveContext): string | undefined {
  for (let k = path.length; k >= min; k--) {
    if (k === 0) return fromFile === posix.join(crate.src, 'main.rs') ? fromFile : crate.root;
    const base = posix.join(crate.src, ...path.slice(0, k));
    for (const f of [`${base}.rs`, `${base}/mod.rs`]) if (ctx.files.has(f)) return f;
  }
  return undefined;
}

export const rust: LanguagePlugin = {
  id: 'rust',
  testPatterns: ['**/tests/**', '**/benches/**'],
  extensions: ['.rs'],
  configFiles: ['Cargo.toml'],
  distinctImports: true,
  grammarPath: () => require.resolve('tree-sitter-rust/tree-sitter-rust.wasm'),
  importsQueryFiles: () => [require.resolve('../queries/imports.scm')],
  toImports(match) {
    const capture = (name: string) => match.captures.find((c) => c.name === name)?.node;
    let at: Node | undefined;
    let paths: string[][];
    const use = capture('import.use');
    const mod = capture('import.mod');
    const path = capture('import.path');
    if (use) {
      at = capture('import.stmt');
      paths = useTree(use, []);
    } else if (mod) {
      at = capture('import.stmt');
      if (at && isTestModule(at)) return [];
      paths = [['self', mod.text]];
    } else if (path) {
      let outer: Node = path;
      while (outer.parent && PATHS.has(outer.parent.type) && outer.parent.childForFieldName('path')?.id === outer.id) {
        outer = outer.parent;
      }
      for (let n = outer.parent; n; n = n.parent) if (n.type === 'use_declaration' || n.type === 'visibility_modifier') return [];
      at = outer;
      paths = [segments(outer.text)];
    } else return [];
    const inline = at && inlineModules(at);
    if (!at || !inline) return [];
    const line = at.startPosition.row + 1;
    return paths.map((p) => ({ specifier: fromFile(p, inline).join('::'), line }));
  },
  setup,
  resolve(ref: ImportRef, fromFile: string, ctx: ResolveContext, raw: unknown): string[] {
    const state = raw as State;
    const path = ref.specifier.split('::');
    const own = state.ofFile.get(fromFile);
    const found = (crate: Crate | undefined, full: string[], min: number) => {
      const file = crate && moduleFile(crate, full, min, fromFile, ctx);
      return file ? [file] : undefined;
    };
    const head = path[0]!;
    if (head === 'crate') return found(own, path.slice(1), 0) ?? [];
    if (head === 'self' || head === 'super') {
      if (!own) return [];
      let up = 0;
      while (path[up] === 'super') up++;
      const here = modulePath(fromFile, own);
      const base = head === 'self' ? here : here.slice(0, Math.max(0, here.length - up));
      return found(own, [...base, ...path.slice(head === 'self' ? 1 : up)], 0) ?? [];
    }
    // `::name` names a crate; a bare `name` is a module in scope here, else a crate.
    if (head === '') return found(state.byName.get(path[1] ?? ''), path.slice(2), 0) ?? [];
    const here = own ? modulePath(fromFile, own) : [];
    return found(own, [...here, ...path], here.length + 1) ?? found(state.byName.get(head), path.slice(1), 0) ?? [];
  },
};

export default rust;
