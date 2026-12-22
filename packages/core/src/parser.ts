import { readFileSync } from 'node:fs';
import { Language, Parser, Query } from 'web-tree-sitter';
import type { ImportRef, LanguagePlugin, ParsedSource } from './language.js';
import { defaultToImports, sparseFileMetadata } from './language.js';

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

export type { ParsedSource } from './language.js';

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
      const root = tree.rootNode;
      const metadata = plugin.fileFacts ? plugin.fileFacts(root) : {
        exports: plugin.exports?.(root),
        types: plugin.types?.(root),
        localUses: plugin.localUses?.(root),
        passThrough: plugin.passThrough?.(root),
      };
      const facts = sparseFileMetadata(metadata);
      if (!plugin.distinctImports) return { imports, declares: [...declares], ...facts };
      const seen = new Set<string>();
      const distinct = imports.filter((ref) => {
        const { line: _, ...metadata } = ref;
        const key = JSON.stringify(metadata);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return { imports: distinct, declares: [...declares], ...facts };
    } finally {
      tree.delete();
    }
  } finally {
    parser.delete();
  }
}
