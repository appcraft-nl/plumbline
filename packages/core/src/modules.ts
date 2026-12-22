// Which unit a file belongs to. The architecture file names folders (or files) by path in its layers and rules; each
// named path is a unit, and a file belongs to the most specific one above it.
import type { PlumblineConfig } from './config.js';
import { containsPath, covers, matchGlob } from './glob.js';

export const ROOT_MODULE = '.';

/** Files no declared path covers are grouped by this many leading folders. */
export const FALLBACK_DEPTH = 2;

export { containsPath, covers } from './glob.js';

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

/** What the architecture file says a path is responsible for, when its layers declare that path itself. */
export function responsibilityOf(config: PlumblineConfig, path: string): string | undefined {
  return Object.hasOwn(config.pathInfo, path) ? config.pathInfo[path]!.responsibility : undefined;
}

/** A layer as people and agents read it: its number from the top (of its group), and its paths with their responsibilities. */
export interface ArchitectureLayer {
  /** The name of the group it belongs to, when the architecture file has groups. */
  group?: string;
  layer: number;
  paths: { path: string; responsibility: string }[];
}

/** The layers of the architecture file, top to bottom, group by group. */
export function architectureLayers(config: PlumblineConfig): ArchitectureLayer[] {
  return config.layers.map((paths, i) => ({ ...layerPosition(config, i), paths: paths.map((path) => ({ path, ...config.pathInfo[path]! })) }));
}

/** The layers that are checked against each other with the layer at `index`: those of its group (`end` excluded), or all. */
export function layerGroup(config: PlumblineConfig, index: number): { name?: string; start: number; end: number } {
  let start = 0;
  for (const { name, size } of config.groups) {
    if (index < start + size) return { name, start, end: start + size };
    start += size;
  }
  return { start: 0, end: config.layers.length };
}

/** Where the layer at `index` sits, for people: its number from the top of its group, and the group. */
export function layerPosition(config: PlumblineConfig, index: number): { group?: string; layer: number } {
  const { name, start } = layerGroup(config, index);
  return { ...(name === undefined ? {} : { group: name }), layer: index - start + 1 };
}

/** The index of the layer whose most specific path covers `path`, or -1. */
export function layerIndex(config: PlumblineConfig, path: string): number {
  let best = -1;
  let depth = -1;
  for (const [index, layer] of config.layers.entries()) {
    for (const declared of layer) {
      const at = declared === ROOT_MODULE ? 0 : declared.split('/').length;
      if (at > depth && containsPath(declared, path)) [best, depth] = [index, at];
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
