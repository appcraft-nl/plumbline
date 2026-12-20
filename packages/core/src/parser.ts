import { readFileSync } from 'node:fs';
import { Language, Parser, Query } from 'web-tree-sitter';
import type { ImportRef, LanguagePlugin } from './language.js';
import { defaultToImports } from './language.js';

let initPromise: Promise<void> | undefined;
const languages = new Map<string, Promise<Language>>();
const queries = new Map<string, Query>();

function init(): Promise<void> {
  initPromise ??= Parser.init();
  return initPromise;
}

async function languageFor(path: string): Promise<Language> {
  let lang = languages.get(path);
  if (!lang) {
    lang = init().then(() => Language.load(path));
    languages.set(path, lang);
  }
  return lang;
}

/** What parsing one file finds: its imports and the names it declares. */
export interface ParsedSource {
  imports: ImportRef[];
  /** Packages or namespaces the file declares, from `@declares.name` captures, without duplicates. */
  declares: string[];
  /** The file only re-exports (see `LanguagePlugin.passThrough`). */
  passThrough?: boolean;
  /** Names the file defines and exports itself (see `LanguagePlugin.exports`); left out when there are none. */
  exports?: string[];
  /** Of `exports`, those that are only types (see `LanguagePlugin.types`); left out when there are none. */
  types?: string[];
  /** Of `exports`, those the file uses itself (see `LanguagePlugin.localUses`); left out when there are none. */
  localUses?: string[];
}

/** Parses source text with the plugin's grammar and returns the imports and declarations it contains. */
export async function parseSource(plugin: LanguagePlugin, extension: string, source: string): Promise<ParsedSource> {
  const grammar = plugin.grammarPath(extension);
  const language = await languageFor(grammar);
  const key = `${plugin.id}:${extension}`;
  let query = queries.get(key);
  if (!query) {
    const source = plugin.importsQueryFiles(extension).map((f) => readFileSync(f, 'utf8')).join('\n');
    query = new Query(language, source);
    queries.set(key, query);
  }
  const parser = new Parser();
  try {
    parser.setLanguage(language);
    const tree = parser.parse(source);
    if (!tree) return { imports: [], declares: [] };
    try {
      const toImports = plugin.toImports ?? defaultToImports;
      const imports: ImportRef[] = [];
      const declares = new Set<string>();
      for (const match of query.matches(tree.rootNode)) {
        for (const c of match.captures) {
          if (c.name === 'declares.name') declares.add((plugin.declaredName?.(c.node) ?? c.node.text).replace(/\s+/g, ''));
        }
        imports.push(...toImports(match, tree.rootNode));
      }
      const exported = plugin.exports?.(tree.rootNode) ?? [];
      const types = plugin.types?.(tree.rootNode) ?? [];
      const localUses = plugin.localUses?.(tree.rootNode) ?? [];
      const facts = {
        ...(plugin.passThrough?.(tree.rootNode) ? { passThrough: true } : {}), ...(exported.length ? { exports: exported } : {}),
        ...(types.length ? { types } : {}), ...(localUses.length ? { localUses } : {}),
      };
      if (!plugin.distinctImports) return { imports, declares: [...declares], ...facts };
      const seen = new Set<string>();
      const distinct = imports.filter((ref) => !seen.has(ref.specifier) && !!seen.add(ref.specifier));
      return { imports: distinct, declares: [...declares], ...facts };
    } finally {
      tree.delete();
    }
  } finally {
    parser.delete();
  }
}
