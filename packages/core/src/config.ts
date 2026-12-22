import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { architectureSchema, describeIssue, FORMAT_VERSION } from './config-schema.js';

export const CONFIG_FILES = ['architecture.yml', 'architecture.yaml', 'plumbline.yml', 'plumbline.yaml'];

export type Severity = 'error' | 'warn';

export interface Rule {
  /** Shown in reports; defaults to a description of the rule. */
  name?: string;
  /** A path (folder or file) or glob over paths (`packages/lang-*`); covers everything below it. */
  from: string;
  /** The source paths must not depend on these paths. */
  deny?: string[];
  /** The source paths may only depend on these paths (plus themselves). */
  allow?: string[];
  severity?: Severity;
  /** Free text for humans and agents: why the rule exists. */
  reason?: string;
}

/** What the architecture file says about a path besides where it sits. */
export interface PathInfo {
  /** What the path is responsible for: what belongs in it, for people and coding agents. */
  responsibility: string;
}

/** A part of the project with layers of its own, beside the other groups. */
export interface LayerGroup {
  name: string;
  /** How many of the layers are its. */
  size: number;
}

export interface PlumblineConfig {
  /** Paths or globs to skip (project-relative); a path skips everything below it. The whole project is scanned otherwise. */
  exclude: string[];
  /**
   * Top to bottom, as paths; each covers everything below it. Code may depend only on lower layers. A nested
   * list is one layer of independent siblings. With `groups`, the layers of each group after those of the one before.
   */
  layers: string[][];
  /** Which of the layers belong together, in order: layers are only checked within a group. Empty without groups. */
  groups: LayerGroup[];
  /** What the layers say about their paths, by path. */
  pathInfo: Record<string, PathInfo>;
  rules: Rule[];
  /** How dependency cycles between units are reported. */
  cycles: Severity | 'off';
  /** Packages, or globs over package names, that do I/O besides those Plumbline knows (see `DEFAULT_IO_PACKAGES`). */
  io: string[];
  /** Absolute path of the file this was loaded from, if any. */
  path?: string;
}

export const DEFAULT_EXCLUDE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'target', 'vendor', '.venv', 'venv',
  '__pycache__', 'coverage', '.next', '.turbo', '.cache', 'obj',
]);

/** Folders never analysed or watched: build output, dependencies and dot-folders. */
export function isSkippedDir(name: string): boolean {
  return DEFAULT_EXCLUDE_DIRS.has(name) || (name.startsWith('.') && name !== '.');
}

export function defaultConfig(): PlumblineConfig {
  return { exclude: [], layers: [], groups: [], pathInfo: {}, rules: [], cycles: 'warn', io: [] };
}

export function findConfigFile(root: string): string | undefined {
  for (const name of CONFIG_FILES) {
    const p = join(root, name);
    if (existsSync(p)) return p;
  }
  return undefined;
}

export class ConfigError extends Error {}

const asList = (v: string | string[] | undefined) => (v === undefined ? [] : typeof v === 'string' ? [v] : v);

export function parseConfig(text: string, path?: string): PlumblineConfig {
  const raw: unknown = parse(text) ?? {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const { version } = raw as Record<string, unknown>;
    if (typeof version === 'number' && version > FORMAT_VERSION) {
      throw new ConfigError(`this file is architecture format version ${version}; this Plumbline reads version ${FORMAT_VERSION}. Upgrade Plumbline.`);
    }
  }
  const result = architectureSchema.safeParse(raw);
  if (!result.success) throw new ConfigError(describeIssue(result.error));
  const file = result.data;
  const cfg = defaultConfig();
  cfg.path = path;
  cfg.exclude = asList(file.exclude).map(normalizeDir);
  // The schema has checked that a layer has either siblings or a path with its responsibility.
  cfg.groups = (file.groups ?? []).map(({ name, layers }) => ({ name, size: layers.length }));
  cfg.layers = (file.layers ?? file.groups?.flatMap((group) => group.layers) ?? []).map((layer) => (layer.siblings ?? [{ path: layer.path!, responsibility: layer.responsibility! }]).map((entry) => {
    const p = normalizeDir(entry.path);
    cfg.pathInfo[p] = { responsibility: entry.responsibility };
    return p;
  }));
  cfg.rules = (file.rules ?? []).map((r, i) => {
    if (r.deny === undefined && r.allow === undefined) throw new ConfigError(`"rules[${i}]" needs "deny" or "allow"`);
    return {
      name: r.name,
      from: normalizeDir(r.from),
      deny: r.deny === undefined ? undefined : asList(r.deny).map(normalizeDir),
      allow: r.allow === undefined ? undefined : asList(r.allow).map(normalizeDir),
      severity: r.severity ?? 'error',
      reason: r.reason,
    } satisfies Rule;
  });
  cfg.cycles = file.cycles ?? cfg.cycles;
  cfg.io = asList(file.io);
  return cfg;
}

export function loadConfig(root: string, explicitPath?: string): PlumblineConfig {
  const path = explicitPath ?? findConfigFile(root);
  if (!path) return defaultConfig();
  return parseConfig(readFileSync(path, 'utf8'), path);
}

function normalizeDir(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\/(?=.)/, '').replace(/\/+$/, '') || '.';
}
