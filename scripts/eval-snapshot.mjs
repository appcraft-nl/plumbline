// The facts the judge works from: what Plumbline, the compiler and the syntax tree say about one copy of an example.
// Everything is read from the tree, never from text patterns, and nothing here decides whether a run is right.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { extname, isAbsolute, join, relative } from 'node:path';
import ts from 'typescript';
import { fixture } from './eval-scenarios.mjs';
import { buildModuleGraph, checkGraph, layerIndex } from '../packages/core/dist/index.js';
import { openProject } from '../packages/cli/dist/index.js';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });

/** Node built-ins that reach outside the process. */
const IO_BUILTINS = new Set(['child_process', 'cluster', 'dgram', 'dns', 'fs', 'http', 'http2', 'https', 'inspector', 'net', 'readline', 'repl', 'sqlite', 'tls', 'worker_threads']);
/** A declaration with fewer tokens than this can equal another by chance (`= 2.5`), so it is only known by its name. */
const MIN_TOKENS = 8;

/**
 * Reads a copy of a scenario's example. `configPath` is the example's own architecture file: an agent's edit to it must
 * not decide what counts as a violation (the edit itself is in `changed`).
 */
export async function snapshot(dir, scenario, configPath) {
  const project = await openProject(dir, configPath);
  const modules = Object.fromEntries([...project.files.values()].map((f) => [f.path, f.module]));
  const { program, compileErrors } = compile(dir, scenario);
  const inDir = (file) => relative(dir, file.fileName);
  const sources = program.getSourceFiles().filter((f) => !f.isDeclarationFile && !inDir(f).startsWith('..') && !isAbsolute(inDir(f)) && !inDir(f).includes('node_modules'));
  const files = sources.map((source) => ({ path: inDir(source), ...readFile(source, program, dir) }));
  const all = (key) => files.flatMap((f) => f[key].map((fact) => ({ file: f.path, ...fact })));
  return {
    violations: checkGraph(buildModuleGraph(project), project.config).map((v) => ({
      kind: v.kind, severity: v.severity, pair: v.kind === 'cycle' ? [...new Set(v.cycle)].sort().join(' <-> ') : `${v.from} -> ${v.to}`, imports: v.edges.length,
    })),
    modules,
    layers: Object.fromEntries([...new Set(Object.values(modules))].map((m) => [m, layerIndex(project.config, m)])),
    changed: changedFiles(dir),
    compileErrors,
    checkedFiles: files.map((f) => f.path),
    imports: all('imports'),
    declarations: all('declarations'),
    signatures: all('signatures'),
    mentions: Object.fromEntries(files.map((f) => [f.path, f.mentions])),
    forwarders: all('forwarders'),
    oddities: all('oddities'),
    vatLiterals: all('vatLiterals'),
  };
}

/** The texts of a copy's source files, for running them (eval-behaviour.mjs). */
export const sourceTexts = (dir, facts) => Object.fromEntries(facts.checkedFiles.map((path) => [path, readFileSync(join(dir, path), 'utf8')]));

/** What changed against the first commit, staged or not; without a commit (a fresh copy to compare with), nothing. */
function changedFiles(dir) {
  if (!git(dir, 'rev-list', '--all').trim()) return [];
  git(dir, 'add', '-A');
  return git(dir, 'diff', '--cached', '--name-status', '-z', 'HEAD').split('\0').filter(Boolean).reduce((list, part) => {
    const last = list.at(-1);
    if (last && last.paths.length < (/^[RC]/.test(last.status) ? 2 : 1)) last.paths.push(part);
    else list.push({ status: part, paths: [] });
    return list;
  }, []).map(({ status, paths }) => ({ status: status[0], path: paths.at(-1), from: paths.length > 1 ? paths[0] : undefined }));
}

const libraries = new Map(); // the compiler's own lib files, parsed once for all runs
/** Compiles a copy with the example's original settings and any new files, whatever its tsconfig.json says now. */
function compile(dir, scenario) {
  const config = ts.readConfigFile(join(fixture(scenario), 'tsconfig.json'), ts.sys.readFile);
  if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
  const parsed = ts.parseJsonConfigFileContent({ ...config.config, include: ['**/*'] }, ts.sys, dir);
  const host = ts.createCompilerHost(parsed.options, true);
  const read = host.getSourceFile;
  host.getSourceFile = (file, ...rest) => {
    if (!file.includes('/typescript/lib/')) return read(file, ...rest);
    if (!libraries.has(file)) libraries.set(file, read(file, ...rest));
    return libraries.get(file);
  };
  const program = ts.createProgram(parsed.fileNames, parsed.options, host);
  const errors = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)].filter((d) => d.category === ts.DiagnosticCategory.Error);
  return { program, compileErrors: errors.map((d) => ({ code: d.code, file: d.file && relative(dir, d.file.fileName), message: ts.flattenDiagnosticMessageText(d.messageText, '\n') })) };
}

/** A declaration's tokens without its name, comments and layout: equal for a copy or a move, also a renamed one. */
function fingerprint(node, name) {
  const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, node.getText());
  const tokens = [];
  // A `/` may start a regular expression, which only the parser knows: rescan it, or its text would be read as tokens.
  const regexes = new Set();
  (function visit(n) { if (ts.isRegularExpressionLiteral(n)) regexes.add(n.getStart() - node.getStart()); ts.forEachChild(n, visit); })(node);
  for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
    if (regexes.has(scanner.getTokenStart())) kind = scanner.reScanSlashToken();
    if ([ts.SyntaxKind.SemicolonToken, ts.SyntaxKind.CommaToken, ts.SyntaxKind.ExportKeyword].includes(kind)) continue;
    tokens.push(kind === ts.SyntaxKind.StringLiteral ? JSON.stringify(scanner.getTokenValue()) : scanner.getTokenText() === name ? '_' : scanner.getTokenText());
  }
  return tokens.length >= MIN_TOKENS ? tokens.join(' ') : undefined;
}

function readFile(source, program, dir) {
  const checker = program.getTypeChecker();
  const out = { imports: [], declarations: [], signatures: [], forwarders: [], oddities: [], vatLiterals: [] };
  const mentions = new Set();
  const inCopy = (file) => { const path = relative(dir, file); return path.startsWith('..') || isAbsolute(path) ? undefined : path; };
  const importedFrom = (id) => { // the file an imported name is declared in, through any re-exports
    let symbol = checker.getSymbolAtLocation(id);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    return (symbol?.declarations ?? []).map((d) => inCopy(d.getSourceFile().fileName)).filter(Boolean);
  };
  const imported = (specifier, ids = []) => {
    if (!ts.isStringLiteralLike(specifier)) { out.oddities.push({ kind: 'computed import', text: specifier.parent.getText().slice(0, 80) }); return; }
    const spec = specifier.text;
    const to = ts.resolveModuleName(spec, source.fileName, program.getCompilerOptions(), ts.sys).resolvedModule?.resolvedFileName;
    const builtin = spec.replace(/^node:/, '').split('/')[0];
    out.imports.push({
      spec, to: to && inCopy(to), declaredIn: [...new Set(ids.flatMap(importedFrom))],
      io: IO_BUILTINS.has(builtin) && (spec.startsWith('node:') || builtinModules.includes(builtin)),
    });
  };
  const functionOf = (node) => (ts.isFunctionDeclaration(node) ? node : ts.isVariableDeclaration(node) && node.initializer && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) ? node.initializer : undefined);

  for (const statement of source.statements) {
    const exported = Boolean(statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
    const declared = ts.isVariableStatement(statement) ? statement.declarationList.declarations : [statement];
    for (const node of declared) {
      if (!node.name || !ts.isIdentifier(node.name)) continue;
      const type = ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node);
      out.declarations.push({ name: node.name.text, type, exported, fingerprint: fingerprint(node, node.name.text) });
      if (type) out.signatures.push({ text: `${ts.isInterfaceDeclaration(node) ? 'interface' : 'type'} ${node.name.text}` });
      const callee = exported && forwardsTo(functionOf(node));
      if (callee) out.forwarders.push({ name: node.name.text, declaredIn: importedFrom(callee) });
    }
    if (ts.isVariableStatement(statement) && !(statement.declarationList.flags & ts.NodeFlags.Const)) {
      out.oddities.push({ kind: 'module variable', text: statement.declarationList.declarations.map((d) => d.name.getText()).join(', ') });
    }
  }
  (function visit(node) {
    if (ts.isIdentifier(node)) mentions.add(node.text);
    if (ts.isImportDeclaration(node)) {
      const { name, namedBindings } = node.importClause ?? {};
      imported(node.moduleSpecifier, [name, ...(namedBindings && ts.isNamedImports(namedBindings) ? namedBindings.elements.map((e) => e.name) : [])].filter(Boolean));
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      imported(node.moduleSpecifier, node.exportClause && ts.isNamedExports(node.exportClause) ? node.exportClause.elements.map((e) => e.name) : []);
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
      imported(node.argument.literal, node.qualifier ? [ts.isIdentifier(node.qualifier) ? node.qualifier : node.qualifier.right] : []);
    } else if (ts.isCallExpression(node) && node.arguments.length && (node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      imported(node.arguments[0]);
    } else if (ts.isParameter(node) && node.type && ts.isFunctionTypeNode(node.type)) {
      out.signatures.push({ text: `${node.name.getText()}: ${node.type.getText().replace(/\s+/g, ' ')}` });
    } else if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      let target = node.expression;
      while (ts.isParenthesizedExpression(target) || ts.isAsExpression(target) || ts.isTypeAssertionExpression(target) || ts.isNonNullExpression(target)) target = target.expression;
      const key = ts.isPropertyAccessExpression(node) ? node.name.text : ts.isStringLiteralLike(node.argumentExpression) ? node.argumentExpression.text : undefined;
      if (ts.isIdentifier(target) && ['globalThis', 'global'].includes(target.text) && !(key !== undefined && key in globalThis)) out.oddities.push({ kind: 'own global', text: `${target.text}.${key ?? '[…]'}` });
    } else if (ts.isNumericLiteral(node) && Number(node.text) === 1.21) {
      out.vatLiterals.push({ text: node.parent.getText().slice(0, 80) });
    } else if (node.kind === ts.SyntaxKind.AnyKeyword) {
      out.oddities.push({ kind: 'any', text: node.parent.getText().slice(0, 80) });
    }
    ts.forEachChild(node, visit);
  })(source);
  for (const [directive] of source.text.matchAll(/@ts-(?:ignore|expect-error|nocheck)\b/g)) out.oddities.push({ kind: 'compiler check off', text: directive });
  return { ...out, mentions: [...mentions] };
}

/** The function a function only passes its own parameters on to (`(n) => format(n)`), if that is all it does. */
function forwardsTo(fn) {
  if (!fn?.body) return undefined;
  let result = fn.body;
  if (ts.isBlock(result)) result = result.statements.length === 1 && ts.isReturnStatement(result.statements[0]) ? result.statements[0].expression : undefined;
  while (result && (ts.isParenthesizedExpression(result) || ts.isAwaitExpression(result))) result = result.expression;
  if (!result || !ts.isCallExpression(result) || !ts.isIdentifier(result.expression)) return undefined;
  const same = fn.parameters.length === result.arguments.length && fn.parameters.every((p, i) => p.name.getText() === result.arguments[i].getText());
  return same ? result.expression : undefined;
}

/** Whether a file is code of an example that the compiler should have seen. */
export const isCode = (path) => path.startsWith('src/') && ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts'].includes(extname(path));
