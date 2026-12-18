import { createRequire } from 'node:module';
import { posix } from 'node:path';
import type { ImportRef, LanguagePlugin, ResolveContext } from '@plumbline/core';

const require = createRequire(import.meta.url);
const NAMESPACES = new Set(['namespace_declaration', 'file_scoped_namespace_declaration']);
const NAMES = new Set(['identifier', 'qualified_name', 'generic_name', 'alias_qualified_name']);

/** A namespace or type name as written, without `global::` and type arguments: `global::A.B.List<int>` → `A.B.List`. */
const plainName = (text: string) => text.replace(/\s+/g, '').replace(/^global::/, '').replace(/<.*$/, '');

/** Files of a namespace that hold type `T`, by the convention that it lives in `T.cs` (partial parts: `T.*.cs`). */
function typeFiles(namespace: string, type: string, ctx: ResolveContext): readonly string[] {
  const files = ctx.declaredBy(namespace);
  const named = files.filter((f) => posix.basename(f) === `${type}.cs` || posix.basename(f).startsWith(`${type}.`));
  return named.length ? named : files;
}

export const csharp: LanguagePlugin = {
  id: 'csharp',
  testPatterns: ['**/*.Tests/**', '**/*.Test/**', '**/*Tests.cs', '**/*Test.cs', '**/test/**', '**/tests/**'],
  extensions: ['.cs'],
  grammarPath: () => require.resolve('tree-sitter-c-sharp/tree-sitter-c_sharp.wasm'),
  importsQueryFiles: () => [require.resolve('../queries/imports.scm')],
  declaredName(node) {
    // `namespace A { namespace B { } }` declares A.B.
    let name = node.text;
    for (let n = node.parent?.parent; n; n = n.parent) {
      if (NAMESPACES.has(n.type)) name = `${n.childForFieldName('name')?.text}.${name}`;
    }
    return name;
  },
  toImports(match) {
    const stmt = match.captures.find((c) => c.name === 'import.stmt')?.node;
    if (!stmt) return [];
    // `using D = A.B.C;`: the target is the last name, after the alias.
    const alias = stmt.childForFieldName('name');
    const target = stmt.namedChildren.filter((n) => n && n.id !== alias?.id && NAMES.has(n.type)).at(-1);
    return target ? [{ specifier: plainName(target.text), line: stmt.startPosition.row + 1 }] : [];
  },
  resolve(ref: ImportRef, _fromFile: string, ctx: ResolveContext): string[] {
    // A namespace (`using A.B;`) depends on every file that declares it.
    const files = ctx.declaredBy(ref.specifier);
    if (files.length) return [...files];
    // A type (`using static A.B.C;`, `using D = A.B.C.Inner;`): the longest namespace that holds the next part.
    const parts = ref.specifier.split('.');
    for (let i = parts.length - 1; i >= 1; i--) {
      const inType = typeFiles(parts.slice(0, i).join('.'), parts[i]!, ctx);
      if (inType.length) return [...inType];
    }
    return [];
  },
};

export default csharp;
