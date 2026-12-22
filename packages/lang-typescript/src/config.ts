import { posix } from 'node:path';
import type { ResolveContext } from '@plumbline/core';

export interface CompilerConfig {
  baseUrl?: string;
  paths?: { dir: string; mappings: Record<string, string[]> };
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

/** Find configurations extended by path or by a package in an ancestor node_modules. */
function extendedConfig(spec: string, dir: string, ctx: ResolveContext): string | undefined {
  const candidates = (path: string) => [path, path + '.json', posix.join(path, 'tsconfig.json')];
  if (spec.startsWith('.') || spec.startsWith('/')) {
    return candidates(posix.join(dir, spec)).find(path => ctx.readFile(path) !== undefined);
  }
  for (;;) {
    const base = posix.join(dir, 'node_modules', spec);
    const manifest = ctx.readFile(posix.join(base, 'package.json'));
    if (manifest) {
      try {
        const path = JSON.parse(manifest).tsconfig;
        if (typeof path === 'string' && ctx.readFile(posix.join(base, path)) !== undefined) return posix.join(base, path);
      } catch {
        // Ignore an invalid package manifest.
      }
    }
    const hit = candidates(base).find(path => ctx.readFile(path) !== undefined);
    if (hit) return hit;
    if (dir === '.') return undefined;
    dir = posix.dirname(dir);
  }
}

/** A config's paths use its effective baseUrl, or the directory that declared the mappings. */
export function compilerConfigs(dirs: ReadonlySet<string>, ctx: ResolveContext): Map<string, CompilerConfig> {
  const byConfig = new Map<string, CompilerConfig>();
  function load(path: string, loading = new Set<string>()): CompilerConfig {
    const cached = byConfig.get(path);
    if (cached) return cached;
    if (loading.has(path)) return {};
    loading.add(path);
    let config: CompilerConfig = {};
    try {
      const text = ctx.readFile(path);
      if (!text) return config;
      const json = parseJsonc(text);
      const dir = posix.dirname(path);
      const extended = Array.isArray(json.extends) ? json.extends : [json.extends];
      for (const spec of extended) {
        if (typeof spec !== 'string') continue;
        const parent = extendedConfig(spec, dir, ctx);
        if (parent) config = { ...config, ...load(parent, loading) };
      }
      const opts = json.compilerOptions ?? {};
      if (typeof opts.baseUrl === 'string') config.baseUrl = posix.join(dir, opts.baseUrl);
      if (opts.paths && typeof opts.paths === 'object') config.paths = { dir, mappings: opts.paths };
    } catch {
      // An unreadable tsconfig only means fewer aliases resolve.
    } finally {
      loading.delete(path);
    }
    byConfig.set(path, config);
    return config;
  }

  const byDir = new Map<string, CompilerConfig>();
  function nearest(dir: string): CompilerConfig {
    const cached = byDir.get(dir);
    if (cached) return cached;
    const path = ['tsconfig.json', 'jsconfig.json'].map(name => posix.join(dir, name))
      .find(path => ctx.readFile(path) !== undefined);
    const config = path ? load(path) : dir === '.' ? {} : nearest(posix.dirname(dir));
    byDir.set(dir, config);
    return config;
  }
  for (const dir of dirs) nearest(dir);
  return byDir;
}

export function resolveAlias(spec: string, config: CompilerConfig | undefined): string[] {
  const paths = config?.paths;
  if (!paths) return [];
  const base = config.baseUrl ?? paths.dir;
  if (Object.hasOwn(paths.mappings, spec)) {
    const targets = paths.mappings[spec];
    return Array.isArray(targets) ? targets.filter(t => typeof t === 'string').map(t => posix.join(base, t)) : [];
  }
  const patterns = Object.keys(paths.mappings).filter(pattern => {
    const star = pattern.indexOf('*');
    return star >= 0 && spec.startsWith(pattern.slice(0, star)) && spec.endsWith(pattern.slice(star + 1))
      && spec.length >= pattern.length - 1;
  }).sort((a, b) => b.indexOf('*') - a.indexOf('*'));
  const pattern = patterns[0];
  if (!pattern) return [];
  const star = pattern.indexOf('*');
  const matched = spec.slice(star, spec.length - (pattern.length - star - 1));
  const targets = paths.mappings[pattern];
  return Array.isArray(targets) ? targets.filter(t => typeof t === 'string').map(t => posix.join(base, t.replace('*', matched))) : [];
}
