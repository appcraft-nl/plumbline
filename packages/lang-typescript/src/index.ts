import { createRequire } from 'node:module';
import { posix } from 'node:path';
import type { ImportRef, LanguagePlugin, ResolveContext } from '@plumbline/core';
import { namedImports, ownExports, ownTypes, ownUses } from './names.js';

const require = createRequire(import.meta.url);
const SOURCE_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
const JS_TO_TS: Record<string, string[]> = { '.js': ['.ts', '.tsx'], '.jsx': ['.tsx'], '.mjs': ['.mts'], '.cjs': ['.cts'] };

interface State {
  baseUrl?: string;
  paths: { prefix: string; suffix: string; wildcard: boolean; targets: string[] }[];
  /** Workspace package name -> package folder. */
  packages: Map<string, { dir: string; main?: string }>;
}

/** Strips comments and trailing commas so tsconfig.json (JSONC) can be parsed. */
function parseJsonc(text: string): any {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      out += text.slice(start, i + 1);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i === -1) break;
      i++;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

function setup(ctx: ResolveContext): State {
  const state: State = { paths: [], packages: new Map() };
  const tsconfig = ctx.readFile('tsconfig.json') ?? ctx.readFile('jsconfig.json');
  if (tsconfig) {
    try {
      const opts = parseJsonc(tsconfig).compilerOptions ?? {};
      if (typeof opts.baseUrl === 'string') state.baseUrl = posix.normalize(opts.baseUrl);
      const base = state.baseUrl ?? '.';
      for (const [pattern, targets] of Object.entries<string[]>(opts.paths ?? {})) {
        const star = pattern.indexOf('*');
        state.paths.push({
          prefix: star === -1 ? pattern : pattern.slice(0, star),
          suffix: star === -1 ? '' : pattern.slice(star + 1),
          wildcard: star !== -1,
          targets: targets.map((t) => posix.join(base, t)),
        });
      }
    } catch {
      // An unreadable tsconfig only means fewer aliases resolve.
    }
  }
  // Workspace packages: any package.json in a folder that holds (or is above) source files.
  const dirs = new Set<string>(['.']);
  for (const f of ctx.files) {
    let d = posix.dirname(f);
    while (d !== '.' && !dirs.has(d)) {
      dirs.add(d);
      d = posix.dirname(d);
    }
  }
  for (const dir of dirs) {
    const text = ctx.readFile(posix.join(dir, 'package.json'));
    if (!text) continue;
    try {
      const pkg = JSON.parse(text);
      if (typeof pkg.name === 'string') state.packages.set(pkg.name, { dir, main: pkg.source ?? pkg.module ?? pkg.main });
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

function resolveWorkspacePackage(spec: string, state: State, files: ReadonlySet<string>): string | undefined {
  const parts = spec.split('/');
  const nameLen = spec.startsWith('@') ? 2 : 1;
  const pkg = state.packages.get(parts.slice(0, nameLen).join('/'));
  if (!pkg) return undefined;
  const sub = parts.slice(nameLen).join('/');
  if (sub) return probe(posix.join(pkg.dir, 'src', sub), files) ?? probe(posix.join(pkg.dir, sub), files);
  const candidates = [posix.join(pkg.dir, 'src/index'), posix.join(pkg.dir, 'index')];
  if (pkg.main) {
    const main = posix.join(pkg.dir, pkg.main).replace(/\.[cm]?js$/, '');
    candidates.push(main, main.replace(/(^|\/)(dist|lib|build|out)\//, '$1src/'));
  }
  for (const c of candidates) {
    const hit = probe(c, files);
    if (hit) return hit;
  }
  return undefined;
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
  passThrough(root) {
    const statements = root.namedChildren.filter((n) => n && n.type !== 'comment' && n.type !== 'hash_bang_line');
    return statements.length > 0 && statements.every((n) => n!.type === 'export_statement' && n!.childForFieldName('source'));
  },
  toImports: namedImports,
  exports: ownExports,
  types: ownTypes,
  localUses: ownUses,
  setup,
  resolve(ref: ImportRef, fromFile: string, ctx: ResolveContext, raw: unknown): string[] {
    const state = raw as State;
    const spec = ref.specifier;
    if (spec.startsWith('.')) {
      const hit = probe(posix.join(posix.dirname(fromFile), spec), ctx.files);
      return hit ? [hit] : [];
    }
    for (const p of state.paths) {
      if (!spec.startsWith(p.prefix) || !spec.endsWith(p.suffix) || (!p.wildcard && spec !== p.prefix)) continue;
      const star = spec.slice(p.prefix.length, spec.length - p.suffix.length);
      for (const t of p.targets) {
        const hit = probe(t.replace('*', star), ctx.files);
        if (hit) return [hit];
      }
    }
    const ws = resolveWorkspacePackage(spec, state, ctx.files);
    if (ws) return [ws];
    if (state.baseUrl) {
      const hit = probe(posix.join(state.baseUrl, spec), ctx.files);
      if (hit) return [hit];
    }
    return [];
  },
};

export default typescript;
