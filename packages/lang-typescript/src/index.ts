import { createRequire } from 'node:module';
import { posix } from 'node:path';
import type { ImportRef, LanguagePlugin, ResolveContext } from '@plumbline/core';
import { ioGlobals } from './globals.js';
import { namedImports, fileFacts } from './names.js';
import { compilerConfigs, resolveAlias, type CompilerConfig } from './config.js';

const require = createRequire(import.meta.url);
const SOURCE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const JS_TO_TS: Record<string, string[]> = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };

interface State {
  configs: Map<string, CompilerConfig>;
  packages: Map<string, { dir: string; main?: string; exports?: unknown }>;
}

function setup(ctx: ResolveContext): State {
  const state: State = { configs: new Map(), packages: new Map() };
  // Workspace packages: any package.json in a folder that holds (or is above) source files.
  const dirs = new Set<string>(['.']);
  for (const f of ctx.files) {
    let d = posix.dirname(f);
    while (d !== '.' && !dirs.has(d)) {
      dirs.add(d);
      d = posix.dirname(d);
    }
  }
  state.configs = compilerConfigs(dirs, ctx);
  for (const dir of dirs) {
    const text = ctx.readFile(posix.join(dir, 'package.json'));
    if (!text) continue;
    try {
      const pkg = JSON.parse(text);
      const main = [pkg.source, pkg.module, pkg.main].find(entry => typeof entry === 'string');
      if (typeof pkg.name === 'string') state.packages.set(pkg.name, { dir, main, exports: pkg.exports });
    } catch {
      // ignore broken package.json
    }
  }
  return state;
}

/** Tries a path as a file, with each source extension, and as a folder with an index file. */
function probe(base: string, files: ReadonlySet<string>): string | undefined {
  const b = posix.normalize(base);
  if (files.has(b)) return b;
  const ext = posix.extname(b);
  for (const alt of JS_TO_TS[ext] ?? []) {
    const c = b.slice(0, -ext.length) + alt;
    if (files.has(c)) return c;
  }
  for (const e of SOURCE_EXTS) if (files.has(b + e)) return b + e;
  for (const e of SOURCE_EXTS) if (files.has(`${b}/index${e}`)) return `${b}/index${e}`;
  return undefined;
}

/** Declared package targets may point at a build output whose source is scanned instead. */
function probePackageTarget(dir: string, target: string, files: ReadonlySet<string>): string | undefined {
  const path = posix.join(dir, target);
  return probe(path, files) ?? probe(path.replace(/(^|\/)(dist|lib|build|out)\//, '$1src/'), files);
}

function exportTargets(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(exportTargets);
  if (!value || typeof value !== 'object') return [];
  // Prefer typed/source targets when available; the parser does not distinguish import and require conditions.
  const conditions = value as Record<string, unknown>;
  return ['source', 'types', 'import', 'require', 'node', 'default'].flatMap(condition => exportTargets(conditions[condition]));
}

function packageExports(value: unknown, subpath: string): string[] {
  const key = subpath ? './' + subpath : '.';
  if (!value || typeof value !== 'object' || Array.isArray(value)) return subpath ? [] : exportTargets(value);
  const entries = value as Record<string, unknown>;
  if (!Object.keys(entries).some(pattern => pattern.startsWith('.'))) return subpath ? [] : exportTargets(value);
  if (Object.hasOwn(entries, key)) return exportTargets(entries[key]);
  const patterns = Object.keys(entries).filter(pattern => {
    const star = pattern.indexOf('*');
    return star >= 0 && key.startsWith(pattern.slice(0, star)) && key.endsWith(pattern.slice(star + 1))
      && key.length >= pattern.length - 1;
  }).sort((a, b) => b.indexOf('*') - a.indexOf('*') || b.length - a.length);
  const pattern = patterns[0];
  if (!pattern) return [];
  const star = pattern.indexOf('*');
  const matched = key.slice(star, key.length - (pattern.length - star - 1));
  return exportTargets(entries[pattern]).map(target => target.replaceAll('*', matched));
}

function resolveWorkspacePackage(spec: string, state: State, files: ReadonlySet<string>): string | undefined {
  const parts = spec.split('/');
  const nameLen = spec.startsWith('@') ? 2 : 1;
  const pkg = state.packages.get(parts.slice(0, nameLen).join('/'));
  if (!pkg) return undefined;
  const sub = parts.slice(nameLen).join('/');
  if (pkg.exports !== undefined) {
    for (const target of packageExports(pkg.exports, sub)) {
      if (!target.startsWith('./')) continue;
      const hit = probePackageTarget(pkg.dir, target, files);
      if (hit) return hit;
    }
    return undefined;
  }
  if (sub) return probe(posix.join(pkg.dir, 'src', sub), files) ?? probe(posix.join(pkg.dir, sub), files);
  const declared = pkg.main && probePackageTarget(pkg.dir, pkg.main, files);
  return declared || probe(posix.join(pkg.dir, 'src/index'), files) || probe(posix.join(pkg.dir, 'index'), files);
}

export const typescript: LanguagePlugin = {
  id: 'typescript',
  testPatterns: ['**/*.test.*', '**/*.spec.*', '**/test/**', '**/tests/**', '**/__tests__/**'],
  extensions: SOURCE_EXTS,
  configFiles: ['tsconfig.json', 'jsconfig.json', 'package.json'],
  grammarPath(ext) {
    if (ext === '.tsx') return require.resolve('tree-sitter-typescript/tree-sitter-tsx.wasm');
    if (['.ts', '.mts', '.cts'].includes(ext)) return require.resolve('tree-sitter-typescript/tree-sitter-typescript.wasm');
    return require.resolve('tree-sitter-javascript/tree-sitter-javascript.wasm');
  },
  importsQueryFiles(ext) {
    const files = [require.resolve('../queries/imports.scm')];
    if (['.ts', '.tsx', '.mts', '.cts'].includes(ext)) files.push(require.resolve('../queries/imports-ts.scm'));
    return files;
  },
  toImports: namedImports,
  fileFacts: (root) => ({ ...fileFacts(root), ioGlobals: ioGlobals(root) }),
  setup,
  resolve(ref: ImportRef, fromFile: string, ctx: ResolveContext, raw: unknown): string[] {
    const state = raw as State;
    const spec = ref.specifier;
    if (spec.startsWith('.')) {
      const hit = probe(posix.join(posix.dirname(fromFile), spec), ctx.files);
      return hit ? [hit] : [];
    }
    const config = state.configs.get(posix.dirname(fromFile));
    for (const candidate of resolveAlias(spec, config)) {
      const hit = probe(candidate, ctx.files);
      if (hit) return [hit];
    }
    const ws = resolveWorkspacePackage(spec, state, ctx.files);
    if (ws) return [ws];
    if (config?.baseUrl) {
      const hit = probe(posix.join(config.baseUrl, spec), ctx.files);
      if (hit) return [hit];
    }
    return [];
  },
};

export default typescript;
