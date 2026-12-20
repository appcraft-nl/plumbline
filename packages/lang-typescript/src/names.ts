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

/** `import type`, `export type … from`, or a `type` specifier: imported or exported for its type only. */
const typeOnly = (node: SyntaxNode) => node.children.some((c) => c?.type === 'type');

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

/** Identifiers by name, once per tree: where a file uses what it binds. */
const identifiersByTree = new WeakMap<Tree, Map<string, SyntaxNode[]>>();
function identifiers(root: SyntaxNode, name: string): SyntaxNode[] {
  let byName = identifiersByTree.get(root.tree);
  if (!byName) {
    byName = new Map();
    for (const id of root.descendantsOfType('identifier')) if (id) byName.set(id.text, [...(byName.get(id.text) ?? []), id]);
    identifiersByTree.set(root.tree, byName);
  }
  return byName.get(name) ?? [];
}

const same = (a: SyntaxNode | null | undefined, b: SyntaxNode) => a?.startIndex === b.startIndex && a.endIndex === b.endIndex;
const BINDS = new Set(['namespace_import', 'import_require_clause']);

/**
 * What a file uses of a module it binds as a whole (`import * as ns`, `const m = require()`): the members it reads
 * (`ns.a`, `ns.T` in a type), then `*` if it uses the binding any other way or not at all, since then any name may be.
 */
function namespaceNames(root: SyntaxNode, local: string): string[] {
  const members = new Set<string>();
  let whole = false;
  let used = false;
  for (const id of identifiers(root, local)) {
    const parent = id.parent;
    if (!parent || BINDS.has(parent.type) || (parent.type === 'variable_declarator' && same(parent.childForFieldName('name'), id))) continue;
    used = true;
    const member = parent.type === 'member_expression' && same(parent.childForFieldName('object'), id) ? parent.childForFieldName('property')
      : parent.type === 'nested_type_identifier' && same(parent.childForFieldName('module'), id) ? parent.childForFieldName('name') : undefined;
    if (member && member.type !== 'private_property_identifier') members.add(member.text);
    else whole = true;
  }
  return whole || !used ? [...members, '*'] : [...members];
}

/** A parameter's name (`...rest` for a rest parameter), or undefined for a pattern or a default value. */
function parameterName(p: SyntaxNode): string | undefined {
  const pattern = p.type === 'required_parameter' ? p.childForFieldName('pattern') : p.type === 'optional_parameter' ? undefined : p;
  if (pattern?.type === 'identifier') return pattern.text;
  if (pattern?.type === 'rest_pattern') {
    const name = children(pattern)[0];
    return name?.type === 'identifier' ? `...${name.text}` : undefined;
  }
  return undefined;
}

/**
 * What a function only passes its call on to: `(a, b) => f(a, b)`, `function g(...xs) { return await m.f(...xs); }`,
 * or an alias (`const g = f`). The callee as written (an identifier or `ns.member`), else undefined.
 */
function forwardedCallee(fn: SyntaxNode): SyntaxNode | undefined {
  const callee = (node: SyntaxNode | null | undefined) => {
    if (node?.type === 'identifier') return node;
    const object = node?.type === 'member_expression' ? node.childForFieldName('object') : undefined;
    return object?.type === 'identifier' && node!.childForFieldName('property')?.type === 'property_identifier' ? node! : undefined;
  };
  if (fn.type === 'identifier' || fn.type === 'member_expression') return callee(fn);
  if (!['function_declaration', 'function_expression', 'arrow_function'].includes(fn.type)) return undefined;
  const single = fn.childForFieldName('parameter');
  const params = single ? [single.text] : children(fn.childForFieldName('parameters')).filter((p) => p.type !== 'comment').map(parameterName);
  if (params.some((p) => p === undefined)) return undefined;
  const body = fn.childForFieldName('body');
  let expr: SyntaxNode | undefined = body ?? undefined;
  if (body?.type === 'statement_block') {
    const statements = children(body).filter((s) => s.type !== 'comment');
    const only = statements.length === 1 ? statements[0]! : undefined;
    expr = only && (only.type === 'return_statement' || only.type === 'expression_statement') ? children(only)[0] : undefined;
  }
  while (expr && (expr.type === 'await_expression' || expr.type === 'parenthesized_expression')) expr = children(expr)[0];
  if (expr?.type !== 'call_expression') return undefined;
  const args = children(expr.childForFieldName('arguments')).filter((a) => a.type !== 'comment').map((a) => {
    if (a.type === 'identifier') return a.text;
    const spread = a.type === 'spread_element' ? children(a)[0] : undefined;
    return spread?.type === 'identifier' ? `...${spread.text}` : undefined;
  });
  if (args.length !== params.length || args.some((a, i) => a !== params[i])) return undefined;
  return callee(expr.childForFieldName('function'));
}

/** Top-level functions (and aliases) with the local name they are declared by. */
function functionsOf(decl: SyntaxNode): [name: string, fn: SyntaxNode][] {
  if (decl.type === 'function_declaration') {
    const name = decl.childForFieldName('name');
    return name ? [[name.text, decl]] : [];
  }
  if (decl.type !== 'lexical_declaration' && decl.type !== 'variable_declaration') return [];
  return children(decl).filter((d) => d.type === 'variable_declarator').flatMap((d): [string, SyntaxNode][] => {
    const name = d.childForFieldName('name');
    const value = d.childForFieldName('value');
    return name?.type === 'identifier' && value ? [[name.text, value]] : [];
  });
}

/**
 * Exported functions that only pass their call on, by the local name they call: the name each is exported as, and
 * the member they call when the local is a namespace (`ns.f`).
 */
const forwardersByTree = new WeakMap<Tree, Map<string, [exported: string, member: string | undefined][]>>();
function forwarders(root: SyntaxNode): Map<string, [exported: string, member: string | undefined][]> {
  let out = forwardersByTree.get(root.tree);
  if (out) return out;
  out = new Map();
  const exported = localExports(root);
  for (const stmt of children(root)) {
    const inline = stmt.type === 'export_statement';
    const decl = inline ? (sourceless(stmt) && !isDefault(stmt) ? stmt.childForFieldName('declaration') : null) : stmt;
    if (!decl) continue;
    for (const [name, fn] of functionsOf(decl)) {
      const names = inline ? [name] : exported.get(name) ?? [];
      const callee = names.length ? forwardedCallee(fn) : undefined;
      if (!callee) continue;
      const [local, member] = callee.type === 'identifier'
        ? [callee.text, undefined] : [callee.childForFieldName('object')!.text, callee.childForFieldName('property')!.text];
      out.set(local, [...(out.get(local) ?? []), ...names.map((as): [string, string | undefined] => [as, member])]);
    }
  }
  forwardersByTree.set(root.tree, out);
  return out;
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
      const types = children(clause).filter((s) => s.type === 'export_specifier' && (typeOnly(owner) || typeOnly(s)))
        .map((s) => s.childForFieldName('name')!.text);
      return { ...ref, names: pairs.map(([, local]) => local), reexportAs: pairs, ...(types.length ? { types } : {}) };
    }
    const bound = bindings(owner);
    const exported = localExports(root);
    const reexportAs = bound.flatMap(([imported, local]) => (exported.get(local) ?? []).map((as): [string, string] => [as, imported]));
    const names = bound.flatMap(([imported, local]) => (imported === '*' && local ? namespaceNames(root, local) : [imported]));
    const forwarded = forwarders(root);
    const forwardedAs = bound.flatMap(([imported, local]) => (forwarded.get(local) ?? []).flatMap(([as, member]): [string, string][] => {
      if (imported === '*') return member ? [[as, member]] : [];
      return member ? [] : [[as, imported]];
    }));
    const types = importedTypes(owner, names);
    return {
      ...ref, names, ...(types.length ? { types } : {}), ...(reexportAs.length ? { reexportAs } : {}), ...(forwardedAs.length ? { forwardedAs } : {}),
    };
  });
}

/** Of the names an import statement brings in, those imported for their type only; none for require() and import(). */
function importedTypes(owner: SyntaxNode, names: string[]): string[] {
  if (owner.type !== 'import_statement') return [];
  if (typeOnly(owner)) return names.filter((n) => n !== '*');
  const named = children(child(owner, 'import_clause')).find((n) => n.type === 'named_imports');
  return children(named).filter((s) => s.type === 'import_specifier' && typeOnly(s)).map((s) => s.childForFieldName('name')!.text);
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

/** Top-level local names by what they declare: types (interfaces, type aliases) and values (everything else). */
function declaredKinds(root: SyntaxNode): { types: Set<string>; values: Set<string> } {
  const types = new Set<string>();
  const values = new Set<string>();
  for (const stmt of children(root)) {
    const node = stmt.type === 'export_statement' ? stmt.childForFieldName('declaration') : stmt;
    if (!node) continue;
    const kind = node.type === 'interface_declaration' || node.type === 'type_alias_declaration' ? types : values;
    for (const name of declared(node)) kind.add(name);
  }
  return { types, values };
}

/** Exported names with the local names they export: `export { a as b }` gives b and a, `export const c` gives c and c. */
function exportedLocals(root: SyntaxNode): [exported: string, local: string][] {
  const out: [string, string][] = [];
  for (const stmt of children(root).filter(sourceless)) {
    const declaration = stmt.childForFieldName('declaration');
    if (declaration) for (const name of declared(declaration)) out.push([name, name]);
    const clause = child(stmt, 'export_clause');
    if (clause) out.push(...clausePairs(clause));
  }
  return out;
}

/** Of the names the file defines and exports itself, those that are only types (an interface or a type alias). */
export function ownTypes(root: SyntaxNode): string[] {
  const { types, values } = declaredKinds(root);
  const own = new Set(ownExports(root));
  return [...new Set(exportedLocals(root).filter(([as, local]) => own.has(as) && types.has(local) && !values.has(local)).map(([as]) => as))];
}

const REFERENCES = ['identifier', 'type_identifier', 'shorthand_property_identifier'];

/** Of the names the file defines and exports itself, those it also uses: in its code or its types, not only where it declares or exports them. */
export function ownUses(root: SyntaxNode): string[] {
  const used = new Set<string>();
  for (const node of root.descendantsOfType(REFERENCES)) {
    const parent = node?.parent;
    if (!node || !parent || parent.type === 'export_specifier' || parent.type === 'export_statement') continue;
    if (same(parent.childForFieldName('name'), node) && (DECLARATIONS.has(parent.type) || parent.type === 'variable_declarator')) continue;
    used.add(node.text);
  }
  const own = new Set(ownExports(root));
  return [...new Set(exportedLocals(root).filter(([as, local]) => own.has(as) && used.has(local)).map(([as]) => as))];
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
