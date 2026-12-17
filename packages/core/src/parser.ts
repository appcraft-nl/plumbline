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

/** Parses source text with the plugin's grammar and returns the imports it contains. */
export async function extractImports(plugin: LanguagePlugin, extension: string, source: string): Promise<ImportRef[]> {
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
    if (!tree) return [];
    try {
      const toImports = plugin.toImports ?? defaultToImports;
      const out: ImportRef[] = [];
      for (const match of query.matches(tree.rootNode)) out.push(...toImports(match, tree.rootNode));
      return out;
    } finally {
      tree.delete();
    }
  } finally {
    parser.delete();
  }
}
