import { createRequire } from 'node:module';
import { posix } from 'node:path';
import type { ImportRef, LanguagePlugin, ResolveContext } from '@plumbline/core';

const require = createRequire(import.meta.url);
type Node = Parameters<NonNullable<LanguagePlugin['declaredName']>>[0];

interface State {
  /** composer.json PSR-4 roots, longest namespace prefix first: `App` → [`src`]. */
  psr4: { prefix: string; dirs: string[] }[];
}

/** `require __DIR__ . '/x.php'` (relative to the file) or `require 'x.php'` (the file's folder, then the root). */
const INCLUDE = /^(__DIR__\s*\.\s*)?(['"])([^'"]+)\2$/;

function setup(ctx: ResolveContext): State {
  const psr4: State['psr4'] = [];
  try {
    const composer = JSON.parse(ctx.readFile('composer.json') ?? '{}');
    for (const section of [composer.autoload, composer['autoload-dev']]) {
      for (const [prefix, dirs] of Object.entries<string | string[]>(section?.['psr-4'] ?? {})) {
        const list = (Array.isArray(dirs) ? dirs : [dirs]).map((d) => posix.normalize(d || '.').replace(/\/$/, ''));
        psr4.push({ prefix: prefix.replace(/\\+$/, ''), dirs: list });
      }
    }
  } catch {
    // An unreadable composer.json only means classes resolve through namespace declarations.
  }
  psr4.sort((a, b) => b.prefix.length - a.prefix.length);
  return { psr4 };
}

/** The file of a class (or interface, trait, enum) `A\B\C`. */
function classFile(name: string, ctx: ResolveContext, state: State): string[] {
  for (const { prefix, dirs } of state.psr4) {
    if (prefix && name !== prefix && !name.startsWith(`${prefix}\\`)) continue;
    const rest = (prefix ? name.slice(prefix.length + 1) : name).replace(/\\/g, '/');
    for (const dir of dirs) {
      const file = posix.join(dir, `${rest}.php`);
      if (ctx.files.has(file)) return [file];
    }
  }
  // Outside PSR-4 (classmaps, older layouts): a file that declares the namespace and is named after the class.
  const cut = name.lastIndexOf('\\');
  if (cut === -1) return [];
  const type = name.slice(cut + 1);
  return ctx.declaredBy(name.slice(0, cut)).filter((f) => posix.basename(f) === `${type}.php`);
}

const insideUse = (node: Node) => {
  for (let n = node.parent; n; n = n.parent) {
    if (n.type === 'namespace_use_declaration' || n.type === 'namespace_definition') return true;
  }
  return false;
};

export const php: LanguagePlugin = {
  id: 'php',
  testPatterns: ['**/tests/**', '**/test/**', '**/*Test.php'],
  extensions: ['.php'],
  configFiles: ['composer.json'],
  distinctImports: true,
  grammarPath: () => require.resolve('tree-sitter-php/tree-sitter-php.wasm'),
  importsQueryFiles: () => [require.resolve('../queries/imports.scm')],
  toImports(match) {
    const { name, node } = match.captures[0]!;
    const line = node.startPosition.row + 1;
    if (name === 'import.use') {
      const target = node.namedChildren.find((n) => n?.type === 'qualified_name' || n?.type === 'name');
      if (!target) return [];
      // In `use A\{B, C as D}` the prefix sits on the declaration around the group.
      const grouped = node.parent?.type === 'namespace_use_group';
      const decl = grouped ? node.parent?.parent : node.parent;
      const prefix = grouped ? decl?.namedChildren.find((n) => n?.type === 'namespace_name')?.text : undefined;
      const full = (prefix ? `${prefix}\\${target.text}` : target.text).replace(/^\\/, '');
      // `use function A\f;` and `use const A\X;` name something in namespace A, not a class file.
      const kind = [...node.children, ...(decl?.children ?? [])].find((n) => n?.type === 'function' || n?.type === 'const');
      if (!kind) return [{ specifier: full, line }];
      const cut = full.lastIndexOf('\\');
      return cut === -1 ? [] : [{ specifier: full.slice(0, cut), names: [full.slice(cut + 1)], line }];
    }
    if (name === 'import.qualified') {
      // Only fully qualified names in code: `\App\Mailer`, not `\strlen` or names already counted in a use.
      const text = node.text.replace(/\s+/g, '');
      if (!/^\\[^\\]+\\/.test(text) || insideUse(node)) return [];
      const parent = node.parent;
      const call = parent?.type === 'function_call_expression' && parent.childForFieldName('function')?.id === node.id;
      if (!call) return [{ specifier: text.slice(1), line }];
      const cut = text.lastIndexOf('\\');
      return [{ specifier: text.slice(1, cut), names: [text.slice(cut + 1)], line }];
    }
    if (name === 'import.include') {
      const text = node.namedChildren[0]?.text.replace(/\s+/g, ' ') ?? '';
      return INCLUDE.test(text) ? [{ specifier: text, line }] : [];
    }
    return [];
  },
  setup,
  resolve(ref: ImportRef, fromFile: string, ctx: ResolveContext, raw: unknown): string[] {
    const include = ref.specifier.match(INCLUDE);
    if (include) {
      const here = posix.join(posix.dirname(fromFile), include[3]!);
      const candidates = include[1] ? [here] : [here, posix.normalize(include[3]!)];
      return candidates.filter((f) => ctx.files.has(f)).slice(0, 1);
    }
    // Functions and constants: every file that declares their namespace.
    if (ref.names?.length) return [...ctx.declaredBy(ref.specifier)];
    // A class, else a namespace imported as a whole (`use App\Models;`).
    const file = classFile(ref.specifier, ctx, raw as State);
    return file.length ? file : [...ctx.declaredBy(ref.specifier)];
  },
};

export default php;
