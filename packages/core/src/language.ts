import type { Node as SyntaxNode, QueryMatch } from 'web-tree-sitter';

/** One import found in a source file, before resolution. */
export interface ImportRef {
  /** The import string as written, e.g. `./util`, `..pkg.mod`, `github.com/x/y`. */
  specifier: string;
  /**
   * Names imported from the specifier, as the imported file exports them (`default` for a default import, `*` for the
   * whole module, none for an import for its side effects), when the plugin records them. Shown to people and agents,
   * and used by languages that import submodules by name (Python). Plumbline follows names re-exported elsewhere.
   */
  names?: string[];
  /** Of `names`, those imported for their type only (`import type`, `import { type T }`, `export type … from`). */
  types?: string[];
  /**
   * Names the importing file exports again of what this import brings in, each with the name it is imported by:
   * `export { a as b } from './x'` and `import { a } from './x'; export { a as b }` both give `[['b', 'a']]`.
   */
  reexportAs?: [exported: string, imported: string][];
  /**
   * Functions the importing file exports that only pass their call on to an imported name, unchanged:
   * `import { f } from './x'; export const g = (a) => f(a)` gives `[['g', 'f']]`. Such a wrapper is a copy in all but name.
   */
  forwardedAs?: [exported: string, imported: string][];
  /** 1-based line of the import. */
  line: number;
  /**
   * A name used in code rather than imported (a Ruby constant): when it resolves to no project file it names
   * something outside the project, such as a framework class, and is left out instead of counted as external.
   */
  reference?: boolean;
  /** For a reference: the namespaces it was written in, outermost first, which it may be relative to. */
  scope?: string[];
  /** The import re-exports what it imports (`export … from`), from an `@import.reexport` capture. */
  reexport?: boolean;
}

/** Optional, serializable facts about the file itself, supplied by a language plugin. */
export interface FileMetadata {
  /** The file only re-exports what other files export. */
  passThrough?: boolean;
  /** Names the file defines and exports itself. */
  exports?: string[];
  /** Of those exports, names that declare only a type. */
  types?: string[];
  /** Of those exports, names the file also uses itself. */
  localUses?: string[];
  /** Globals that do I/O the file uses (`fetch`), which no import shows. */
  ioGlobals?: string[];
}

/** What parsing one file finds, before resolving imports. */
export interface ParsedSource extends FileMetadata {
  imports: ImportRef[];
  /** Packages or namespaces declared by the file, without duplicates. */
  declares: string[];
}

/** Fill in omitted metadata for the live project. */
export function normalizeParsedSource(parsed: ParsedSource): Required<ParsedSource> {
  return {
    ...parsed,
    passThrough: parsed.passThrough ?? false,
    exports: parsed.exports ?? [],
    types: parsed.types ?? [],
    localUses: parsed.localUses ?? [],
    ioGlobals: parsed.ioGlobals ?? [],
  };
}

/** Keep optional metadata sparse, including when a custom cache caller supplies explicit defaults. */
export function sparseFileMetadata(metadata: FileMetadata): FileMetadata {
  return Object.fromEntries(Object.entries(metadata).filter(([, value]) =>
    value !== undefined && value !== false && (!Array.isArray(value) || value.length > 0),
  ));
}

/** What a resolver can see of the project. Paths are project-relative, POSIX style. */
export interface ResolveContext {
  /** Absolute project root. */
  root: string;
  /** Every source file in the project, project-relative. */
  files: ReadonlySet<string>;
  /** Reads a project file (for config such as tsconfig.json or go.mod). Returns undefined if missing. */
  readFile(relPath: string): string | undefined;
  /** Files of this language that declare a name (a Java package, a C# namespace), from `@declares.name` captures. */
  declaredBy(name: string): readonly string[];
}

/**
 * A language plugin: the only part of Plumbline that knows about a specific language.
 * Everything else (parsing, graph, matrix, rules, watching) is shared.
 */
export interface LanguagePlugin {
  id: string;
  /** File extensions this plugin handles, with leading dot. */
  extensions: string[];
  /** Project-relative globs for test files this plugin skips. */
  testPatterns?: string[];
  /** Absolute path of the tree-sitter grammar (.wasm) to use for a file extension. */
  grammarPath(extension: string): string;
  /**
   * Absolute paths of the tree-sitter query files (.scm) that find imports for a file extension; read and joined in
   * order. A `@declares.name` capture records a name the file declares (its package or namespace), for `declaredBy`.
   */
  importsQueryFiles(extension: string): string[];
  /** The name a `@declares.name` capture declares. Defaults to its text; C# prefixes the enclosing namespaces. */
  declaredName?(node: SyntaxNode): string;
  /** Collect file metadata in one pass. When supplied, replaces all four legacy metadata callbacks below. */
  fileFacts?(root: SyntaxNode): FileMetadata;
  /**
   * Whether a parsed file only forwards what other files export (a TypeScript file of `export … from` statements).
   * Its importers are then checked against what it re-exports too, so it cannot carry a dependency past a rule.
   */
  passThrough?(root: SyntaxNode): boolean;
  /**
   * Names a parsed file defines and exports itself, not those it re-exports. Lets a name re-exported with `export *`
   * be followed to the file that defines it, and finds files that export the same name (look-alikes).
   */
  exports?(root: SyntaxNode): string[];
  /** Of `exports`, the names that declare only a type (a TypeScript interface or type alias), not a value. */
  types?(root: SyntaxNode): string[];
  /** Of `exports`, the names the file uses itself besides declaring and exporting them. */
  localUses?(root: SyntaxNode): string[];
  /** Turns one query match into import refs. Defaults to the text of every `@import.source` and `@import.reexport` capture. */
  toImports?(match: QueryMatch, root: SyntaxNode): ImportRef[];
  /**
   * Keep only the first import of each distinct reference in a file. For plugins that count references in code (Rust paths,
   * Ruby constants) rather than import statements, so a name used often weighs as one import.
   */
  distinctImports?: boolean;
  /** Files whose change means every import must be resolved again (tsconfig.json, go.mod...). */
  configFiles?: string[];
  /**
   * Prepare resolver state (read tsconfig paths, go.mod module...). Called on scan and when a config file or source file set changes.
   * Returns an opaque state object handed back to `resolve`.
   */
  setup?(ctx: ResolveContext): unknown;
  /** Resolve an import to project files. Return [] for external or unresolvable imports. */
  resolve(ref: ImportRef, fromFile: string, ctx: ResolveContext, state: unknown): string[];
}

export function defaultToImports(match: QueryMatch): ImportRef[] {
  return match.captures
    .filter((c) => c.name === 'import.source' || c.name === 'import.reexport')
    .map((c) => ({
      specifier: stripQuotes(c.node.text), line: c.node.startPosition.row + 1, ...(c.name === 'import.reexport' ? { reexport: true } : {}),
    }));
}

export function stripQuotes(s: string): string {
  return s.replace(/^[`'"]+|[`'"]+$/g, '');
}
