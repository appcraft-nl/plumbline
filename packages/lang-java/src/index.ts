import { createRequire } from 'node:module';
import { posix } from 'node:path';
import type { ImportRef, LanguagePlugin, ResolveContext } from '@plumbline/core';

const require = createRequire(import.meta.url);

/** The files of a package that hold a top-level type, by the Java rule that a public type `C` lives in `C.java`. */
function typeFiles(pkg: string, type: string, ctx: ResolveContext): string[] {
  return ctx.declaredBy(pkg).filter((f) => posix.basename(f) === `${type}.java`);
}

export const java: LanguagePlugin = {
  id: 'java',
  testPatterns: ['**/src/test/**', '**/*Test.java', '**/*Tests.java', '**/test/**', '**/tests/**'],
  extensions: ['.java'],
  grammarPath: () => require.resolve('tree-sitter-java/tree-sitter-java.wasm'),
  importsQueryFiles: () => [require.resolve('../queries/imports.scm')],
  toImports(match) {
    const name = match.captures.find((c) => c.name === 'import.name');
    const stmt = match.captures.find((c) => c.name === 'import.stmt');
    if (!name || !stmt) return [];
    const onDemand = stmt.node.children.some((n) => n?.type === 'asterisk');
    return [{ specifier: onDemand ? `${name.node.text}.*` : name.node.text, line: stmt.node.startPosition.row + 1 }];
  },
  resolve(ref: ImportRef, _fromFile: string, ctx: ResolveContext): string[] {
    const spec = ref.specifier.replace(/\s+/g, '');
    const onDemand = spec.endsWith('.*');
    const parts = (onDemand ? spec.slice(0, -2) : spec).split('.');
    // `import a.b.*` takes every type in package a.b; when no file declares it, a.b is a type and `*` its members.
    if (onDemand && ctx.declaredBy(parts.join('.')).length) return [...ctx.declaredBy(parts.join('.'))];
    // The longest package that holds the next part as a type: covers nested types (a.b.C.Inner) and static
    // members (a.b.C.m, a.b.C.*).
    for (let i = parts.length - 1; i >= 1; i--) {
      const files = typeFiles(parts.slice(0, i).join('.'), parts[i]!, ctx);
      if (files.length) return files;
    }
    return [];
  },
};

export default java;
