// Which unit a file belongs to. The architecture file names folders (or files) by path in its layers and rules; each
// named path is a unit, and a file belongs to the most specific one above it.
import type { PlumblineConfig } from './config.js';
import { hasGlob, matchGlob } from './glob.js';

export const ROOT_MODULE = '.';

/** Files no declared path covers are grouped by this many leading folders. */
export const FALLBACK_DEPTH = 2;

/** True for a project-relative path or a descendant of it. */
export function containsPath(parent: string, path: string): boolean {
  return parent === '.' || path === parent || path.startsWith(`${parent}/`);
}

/** Whether `pattern` covers a path: the same path, anything below it, or a match of its glob. */
export function covers(pattern: string, path: string): boolean {
  if (pattern !== '.' && hasGlob(pattern)) return matchGlob(pattern, path) || matchGlob(`${pattern}/**`, path);
  return containsPath(pattern, path);
}

const declared = new WeakMap<PlumblineConfig, string[]>();

/** Every path the layers and rules name. */
export function declaredPaths(config: PlumblineConfig): string[] {
  let paths = declared.get(config);
  if (!paths) {
    const named = [...config.layers.flat(), ...config.rules.flatMap((r) => [r.from, ...(r.deny ?? []), ...(r.allow ?? [])])];
    paths = [...new Set(named)];
    declared.set(config, paths);
  }
  return paths;
}

/** The deepest concrete path that matches the pattern and covers the given path segments. */
function unitFor(pattern: string, parts: string[]): [unit: string, depth: number] | undefined {
  if (pattern === '.') return [pattern, 0];
  if (parts[0] === '.') return undefined;
  const recursive = pattern.includes('**');
  const min = recursive ? 1 : pattern.split('/').length;
  for (let depth = recursive ? parts.length : Math.min(min, parts.length); depth >= min; depth--) {
    const prefix = parts.slice(0, depth).join('/');
    if (matchGlob(pattern, prefix)) return [prefix, depth];
  }
  return undefined;
}

/** What the architecture file says a path is responsible for: declared for the path itself, or for a glob it matches. */
export function responsibilityOf(config: PlumblineConfig, path: string): string | undefined {
  if (Object.hasOwn(config.pathInfo, path)) return config.pathInfo[path]!.responsibility;
  for (const [pattern, info] of Object.entries(config.pathInfo)) if (hasGlob(pattern) && matchGlob(pattern, path)) return info.responsibility;
  return undefined;
}

/** A layer as people and agents read it: its number from the top, and its paths with their responsibilities. */
export interface ArchitectureLayer {
  layer: number;
  paths: { path: string; responsibility?: string }[];
}

/** The layers of the architecture file, top to bottom, as it declares them (globs stay globs). */
export function architectureLayers(config: PlumblineConfig): ArchitectureLayer[] {
  return config.layers.map((paths, i) => ({ layer: i + 1, paths: paths.map((path) => ({ path, ...config.pathInfo[path] })) }));
}

export function layerIndex(config: PlumblineConfig, path: string): number {
  const parts = path.split('/');
  let best = -1;
  let depth = -1;
  for (const [index, layer] of config.layers.entries()) {
    for (const pattern of layer) {
      const match = unitFor(pattern, parts);
      if (match && match[1] > depth) {
        best = index;
        depth = match[1];
      }
    }
  }
  return best;
}

/**
 * The unit a project-relative file (or folder) belongs to: the most specific declared path that covers it, else its
 * first `depth` folders (or `.` for a file at the top).
 */
export function moduleOf(path: string, config: PlumblineConfig, depth = FALLBACK_DEPTH, kind: 'file' | 'folder' = 'file'): string {
  const parts = path.split('/');
  let best: [unit: string, depth: number] | undefined;
  for (const p of declaredPaths(config)) {
    const match = unitFor(p, parts);
    if (match && (!best || match[1] > best[1])) best = match;
  }
  if (best) return best[0];
  const dirs = kind === 'folder' ? parts.filter((p) => p !== ROOT_MODULE) : parts.slice(0, -1);
  return dirs.length ? dirs.slice(0, depth).join('/') : ROOT_MODULE;
}

export function isExcluded(file: string, config: PlumblineConfig): boolean {
  return config.exclude.some((p) => covers(p, file));
}
