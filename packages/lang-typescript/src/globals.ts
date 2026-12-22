// Which globals that do I/O a TypeScript or JavaScript file uses (`fetch`, `localStorage`): I/O that no import shows.
// A name the file binds itself, such as an injected `fetch` parameter, is not the global.
import type { LanguagePlugin } from '@plumbline/core';
import { boundNames, children, declared, identifiers, importedLocals } from './names.js';

type SyntaxNode = Parameters<NonNullable<LanguagePlugin['fileFacts']>>[0];

/** Network and storage only: `console` and the clock are not listed (see "Known limits" in docs/how-it-works.md). */
const IO_GLOBALS = [
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'localStorage', 'sessionStorage', 'indexedDB', 'Deno', 'Bun',
];
const GLOBAL_OBJECTS = ['globalThis', 'window', 'self', 'global'];
/** Where an identifier names something other than a value in scope: an import or export by that name, or a type. */
const NOT_USES = new Set(['import_specifier', 'export_specifier', 'type_query']);

/** The I/O globals a file uses, by name or as a member of the global object (`window.localStorage`). */
export function ioGlobals(root: SyntaxNode): string[] {
  const imported = importedLocals(root);
  const isGlobal = (id: SyntaxNode) => !NOT_USES.has(id.parent?.type ?? '') && !imported.has(id.text) && !isBound(id);
  const shorthands = root.descendantsOfType('shorthand_property_identifier');
  const members = new Set(GLOBAL_OBJECTS.flatMap((object) => identifiers(root, object)).flatMap((id) => {
    const parent = id.parent;
    const isObject = parent?.type === 'member_expression' && parent.childForFieldName('object')?.startIndex === id.startIndex;
    return isObject && isGlobal(id) ? [parent.childForFieldName('property')?.text] : [];
  }));
  return IO_GLOBALS.filter((name) => members.has(name) || identifiers(root, name).some(isGlobal)
    || shorthands.some((id) => id?.text === name && isGlobal(id)));
}

/** Whether a scope around an identifier binds its name. */
function isBound(id: SyntaxNode): boolean {
  for (let scope = id.parent; scope; scope = scope.parent) if (bindsIn(scope).includes(id.text)) return true;
  return false;
}

/** The names a node binds for the code inside it: parameters, a block's declarations, loop variables, a caught error. */
function bindsIn(scope: SyntaxNode): string[] {
  if (scope.type === 'program' || scope.type === 'statement_block') {
    return children(scope).flatMap((stmt) => declared((stmt.type === 'export_statement' && stmt.childForFieldName('declaration')) || stmt));
  }
  if (scope.type === 'for_statement') return children(scope).flatMap(declared);
  if (scope.type === 'for_in_statement') return boundNames(scope.childForFieldName('left'));
  if (scope.type === 'catch_clause') return boundNames(scope.childForFieldName('parameter'));
  const parameters = scope.childForFieldName('parameters');
  if (!parameters && scope.type !== 'arrow_function') return [];
  return [
    ...(scope.type === 'function_expression' ? boundNames(scope.childForFieldName('name')) : []),
    ...boundNames(scope.childForFieldName('parameter')),
    ...children(parameters).flatMap((p) => boundNames(p.childForFieldName('pattern') ?? p)),
  ];
}
