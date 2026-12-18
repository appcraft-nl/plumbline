import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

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

export interface PlumblineConfig {
  /** Paths or globs to skip (project-relative); a path skips everything below it. The whole project is scanned otherwise. */
  exclude: string[];
  /**
   * Top to bottom, as paths or globs; each covers everything below it. Code may depend only on lower layers. A nested
   * list is one layer of independent siblings.
   */
  layers: string[][];
  rules: Rule[];
  /** How dependency cycles between units are reported. */
  cycles: Severity | 'off';
  /** Absolute path of the file this was loaded from, if any. */
  path?: string;
}

export const DEFAULT_EXCLUDE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'target', 'vendor', '.venv', 'venv',
  '__pycache__', 'coverage', '.next', '.turbo', '.cache',
]);

/** Folders never analysed or watched: build output, dependencies and dot-folders. */
export function isSkippedDir(name: string): boolean {
  return DEFAULT_EXCLUDE_DIRS.has(name) || (name.startsWith('.') && name !== '.');
}

export function defaultConfig(): PlumblineConfig {
  return { exclude: [], layers: [], rules: [], cycles: 'warn' };
}

export function findConfigFile(root: string): string | undefined {
  for (const name of CONFIG_FILES) {
    const p = join(root, name);
    if (existsSync(p)) return p;
  }
  return undefined;
}

export class ConfigError extends Error {}

// Keys of earlier versions, and what replaces them.
const REMOVED: Record<string, string> = {
  include: 'everything is scanned except what "exclude" lists',
  modules: 'name folders by path in "layers" and "rules" (for example "- src/ui"); each named path is a unit',
  moduleDepth: 'name folders by path in "layers" and "rules"; each named path is a unit',
};

function toList(v: unknown, field: string): string[] {
  if (v === undefined || v === null) return [];
  if (typeof v === 'string') return [v];
  if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[];
  throw new ConfigError(`"${field}" must be a string or a list of strings`);
}

export function parseConfig(text: string, path?: string): PlumblineConfig {
  const raw = (parse(text) ?? {}) as Record<string, unknown>;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new ConfigError('architecture file must be a mapping');
  const cfg = defaultConfig();
  cfg.path = path;
  for (const [key, instead] of Object.entries(REMOVED)) if (raw[key] !== undefined) throw new ConfigError(`"${key}" is no longer supported: ${instead}`);
  cfg.exclude = toList(raw.exclude, 'exclude').map(normalizeDir);
  if (raw.layers !== undefined) {
    if (!Array.isArray(raw.layers)) throw new ConfigError('"layers" must be a list');
    cfg.layers = raw.layers.map((l, i) => toList(l, `layers[${i}]`).map(normalizeDir));
  }
  if (raw.rules !== undefined) {
    if (!Array.isArray(raw.rules)) throw new ConfigError('"rules" must be a list');
    cfg.rules = raw.rules.map((r, i) => {
      const o = r as Record<string, unknown>;
      if (typeof o?.from !== 'string') throw new ConfigError(`rules[${i}].from must be a path or glob`);
      if (o.deny === undefined && o.allow === undefined) throw new ConfigError(`rules[${i}] needs "deny" or "allow"`);
      const sev = o.severity ?? 'error';
      if (sev !== 'error' && sev !== 'warn') throw new ConfigError(`rules[${i}].severity must be error or warn`);
      return {
        name: typeof o.name === 'string' ? o.name : undefined,
        from: normalizeDir(o.from),
        deny: o.deny === undefined ? undefined : toList(o.deny, `rules[${i}].deny`).map(normalizeDir),
        allow: o.allow === undefined ? undefined : toList(o.allow, `rules[${i}].allow`).map(normalizeDir),
        severity: sev,
        reason: typeof o.reason === 'string' ? o.reason : undefined,
      } satisfies Rule;
    });
  }
  if (raw.cycles !== undefined) {
    if (raw.cycles !== 'error' && raw.cycles !== 'warn' && raw.cycles !== 'off') throw new ConfigError('"cycles" must be error, warn or off');
    cfg.cycles = raw.cycles;
  }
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
