// Which names a TypeScript or JavaScript file imports, exports again, and defines and exports itself. Statements are
// read from the syntax tree, so only top-level `export` statements and CommonJS `exports.x =` assignments count.
import { defaultToImports, type ImportRef, type LanguagePlugin } from '@plumbline/core';

type ToImports = NonNullable<LanguagePlugin['toImports']>;
type QueryMatch = Parameters<ToImports>[0];
type SyntaxNode = Parameters<ToImports>[1];
type Tree = SyntaxNode['tree'];

const DECLARATIONS = new Set([
  'function_declaration', 'generator_function_declaration', 'class_declaration', 'abstract_class_declaration',
  'interface_declaration', 'type_alias_declaration', 'enum_declaration', 'internal_module', 'module',
]);

const children = (node: SyntaxNode | null | undefined) => (node?.namedChildren ?? []).filter((n): n is SyntaxNode => !!n);
const child = (node: SyntaxNode, type: string) => children(node).find((n) => n.type === type);

/** `export { a, b as c }` (with or without a source) as [exported, local] pairs. */
function clausePairs(clause: SyntaxNode): [exported: string, local: string][] {
  return children(clause).filter((s) => s.type === 'export_specifier').map((s) => {
    const name = s.childForFieldName('name')!.text;
    return [s.childForFieldName('alias')?.text ?? name, name];
  });
}

const sourceless = (stmt: SyntaxNode) => stmt.type === 'export_statement' && !stmt.childForFieldName('source');
const isDefault = (stmt: SyntaxNode) => stmt.children.some((c) => c?.type === 'default');

/** Local names a file exports with `export { … }` or `export default name`, each with the names it exports them as. */
const localExportsByTree = new WeakMap<Tree, Map<string, string[]>>();
function localExports(root: SyntaxNode): Map<string, string[]> {
  let out = localExportsByTree.get(root.tree);
  if (out) return out;
  out = new Map();
  const add = (local: string, exported: string) => out!.set(local, [...(out!.get(local) ?? []), exported]);
  for (const stmt of children(root).filter(sourceless)) {
    const clause = child(stmt, 'export_clause');
    if (clause) for (const [exported, local] of clausePairs(clause)) add(local, exported);
    const value = stmt.childForFieldName('value');
    if (isDefault(stmt) && value?.type === 'identifier') add(value.text, 'default');
  }
  localExportsByTree.set(root.tree, out);
  return out;
}

/** The names of a destructuring pattern, by property: `{ a, b: c, ...rest }` gives a, b and `*`. */
function patternNames(pattern: SyntaxNode): [imported: string, local: string][] {
  return children(pattern).flatMap((p): [string, string][] => {
    if (p.type === 'shorthand_property_identifier_pattern') return [[p.text, p.text]];
    if (p.type === 'object_assignment_pattern') {
      const left = p.childForFieldName('left')!;
      return left.type === 'shorthand_property_identifier_pattern' ? [[left.text, left.text]] : [];
    }
    if (p.type === 'pair_pattern') {
      const value = p.childForFieldName('value');
      return [[p.childForFieldName('key')!.text, value?.type === 'identifier' ? value.text : '']];
    }
    if (p.type === 'rest_pattern') return [['*', '']];
    return [];
  });
}

/** What an import binds: each imported name with the local name it is bound to ('' when it binds none). */
function bindings(owner: SyntaxNode): [imported: string, local: string][] {
  if (owner.type === 'import_statement') {
    const clause = child(owner, 'import_clause');
    return children(clause).flatMap((n): [string, string][] => {
      if (n.type === 'identifier') return [['default', n.text]];
      if (n.type === 'namespace_import') return [['*', child(n, 'identifier')?.text ?? '']];
      if (n.type !== 'named_imports') return [];
      return children(n).filter((s) => s.type === 'import_specifier').map((s) => {
        const name = s.childForFieldName('name')!.text;
        return [name, s.childForFieldName('alias')?.text ?? name];
      });
    });
  }
  if (owner.type === 'import_require_clause') return [['*', child(owner, 'identifier')?.text ?? '']];
  // require() or import(): what a declaration destructures from it, else the whole module.
  let call = owner.parent!;
  if (call.parent?.type === 'await_expression') call = call.parent;
  const declarator = call.parent?.type === 'variable_declarator' ? call.parent : undefined;
  const pattern = declarator?.childForFieldName('name');
  if (pattern?.type === 'object_pattern') return patternNames(pattern);
  return [['*', pattern?.type === 'identifier' ? pattern.text : '']];
}

/** Import refs with the names each import brings in and exports again. */
export function namedImports(match: QueryMatch, root: SyntaxNode): ImportRef[] {
  const refs = defaultToImports(match);
  const fragments = match.captures.filter((c) => c.name === 'import.source' || c.name === 'import.reexport').map((c) => c.node);
  return refs.map((ref, i) => {
    const owner = fragments[i]!.parent!.parent!;
    if (owner.type === 'export_statement') {
      const clause = child(owner, 'export_clause');
      if (!clause) {
        const namespace = child(owner, 'namespace_export');
        const as = namespace && children(namespace).at(-1)?.text;
        return { ...ref, names: ['*'], ...(as ? { reexportAs: [[as, '*']] as [string, string][] } : {}) };
      }
      const pairs = clausePairs(clause);
      return { ...ref, names: pairs.map(([, local]) => local), reexportAs: pairs };
    }
    const bound = bindings(owner);
    const exported = localExports(root);
    const reexportAs = bound.flatMap(([imported, local]) => (exported.get(local) ?? []).map((as): [string, string] => [as, imported]));
    return { ...ref, names: bound.map(([imported]) => imported), ...(reexportAs.length ? { reexportAs } : {}) };
  });
}

/** Local names the file binds by importing them. */
function importedLocals(root: SyntaxNode): Set<string> {
  const out = new Set<string>();
  for (const stmt of children(root)) {
    if (stmt.type === 'import_statement') for (const [, local] of bindings(child(stmt, 'import_require_clause') ?? stmt)) out.add(local);
    if (stmt.type === 'lexical_declaration' || stmt.type === 'variable_declaration') {
      for (const declarator of children(stmt).filter((d) => d.type === 'variable_declarator')) {
        let value = declarator.childForFieldName('value');
        if (value?.type === 'await_expression') value = children(value)[0];
        const fn = value?.type === 'call_expression' ? value.childForFieldName('function') : undefined;
        if (fn && (fn.type === 'import' || (fn.type === 'identifier' && fn.text === 'require'))) {
          const args = value!.childForFieldName('arguments');
          if (args) for (const [, local] of bindings(args)) out.add(local);
        }
      }
    }
  }
  out.delete('');
  return out;
}

/** The names of what a declaration declares: `const a = 1, b = 2` gives a and b. */
function declared(node: SyntaxNode): string[] {
  if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
    return children(node).filter((d) => d.type === 'variable_declarator').flatMap((d) => {
      const name = d.childForFieldName('name');
      return name?.type === 'identifier' ? [name.text] : [];
    });
  }
  if (node.type === 'ambient_declaration') return children(node).flatMap(declared);
  if (DECLARATIONS.has(node.type)) return [node.childForFieldName('name')?.text ?? ''].filter(Boolean);
  return [];
}

/** `exports.name = …` or `module.exports.name = …`: the name. */
function commonJsExport(stmt: SyntaxNode): string | undefined {
  const assignment = stmt.type === 'expression_statement' ? children(stmt)[0] : undefined;
  const left = assignment?.type === 'assignment_expression' ? assignment.childForFieldName('left') : undefined;
  if (left?.type !== 'member_expression') return undefined;
  const object = left.childForFieldName('object')!.text;
  return object === 'exports' || object === 'module.exports' ? left.childForFieldName('property')?.text : undefined;
}

/** Names the file defines and exports itself, in order. */
export function ownExports(root: SyntaxNode): string[] {
  const imported = importedLocals(root);
  const out: string[] = [];
  for (const stmt of children(root)) {
    const name = commonJsExport(stmt);
    if (name) out.push(name);
    if (!sourceless(stmt)) continue;
    if (isDefault(stmt)) {
      const value = stmt.childForFieldName('value');
      if (!(value?.type === 'identifier' && imported.has(value.text))) out.push('default');
      continue;
    }
    const declaration = stmt.childForFieldName('declaration');
    if (declaration) out.push(...declared(declaration));
    const clause = child(stmt, 'export_clause');
    if (clause) for (const [exported, local] of clausePairs(clause)) if (!imported.has(local)) out.push(exported);
  }
  return [...new Set(out)];
}
