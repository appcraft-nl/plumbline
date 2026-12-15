import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

export const CONFIG_FILES = ['architecture.yml', 'architecture.yaml', 'plumbline.yml', 'plumbline.yaml'];

export type Severity = 'error' | 'warn';

export interface Rule {
  /** Shown in reports; defaults to a description of the rule. */
  name?: string;
  /** Module name or glob over module names (`lang-*`). */
  from: string;
  /** The `from` modules must not depend on these. */
  deny?: string[];
  /** The `from` modules may only depend on these (plus themselves). */
  allow?: string[];
  severity?: Severity;
  /** Free text for humans and agents: why the rule exists. */
  reason?: string;
}

export interface PlumblineConfig {
  /** Folders (project-relative) to scan. Default: the whole project. */
  include: string[];
  /** Globs of files to skip, matched against project-relative paths. */
  exclude: string[];
  /** Explicit modules: name -> folder/file prefix or glob (one or several). First match wins. */
  modules: Record<string, string[]>;
  /** Files that match no explicit module are grouped by their first N folders. */
  moduleDepth: number;
  /** Top to bottom. A module may depend only on modules in lower layers. A nested list is one layer of independent siblings. */
  layers: string[][];
  rules: Rule[];
  /** How dependency cycles between modules are reported. */
  cycles: Severity | 'off';
  /** Absolute path of the file this was loaded from, if any. */
  path?: string;
}

export const DEFAULT_EXCLUDE_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'target', 'vendor', '.venv', 'venv',
  '__pycache__', 'coverage', '.next', '.turbo', '.cache',
]);

export function defaultConfig(): PlumblineConfig {
  return { include: ['.'], exclude: [], modules: {}, moduleDepth: 2, layers: [], rules: [], cycles: 'warn' };
}

export function findConfigFile(root: string): string | undefined {
  for (const name of CONFIG_FILES) {
    const p = join(root, name);
    if (existsSync(p)) return p;
  }
  return undefined;
}

export class ConfigError extends Error {}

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
  if (raw.include !== undefined) cfg.include = toList(raw.include, 'include').map(normalizeDir);
  cfg.exclude = toList(raw.exclude, 'exclude');
  if (raw.modules !== undefined) {
    if (typeof raw.modules !== 'object' || Array.isArray(raw.modules)) throw new ConfigError('"modules" must map module names to paths');
    for (const [name, v] of Object.entries(raw.modules as Record<string, unknown>)) {
      cfg.modules[name] = toList(v, `modules.${name}`).map(normalizeDir);
    }
  }
  if (raw.moduleDepth !== undefined) {
    if (typeof raw.moduleDepth !== 'number' || raw.moduleDepth < 1) throw new ConfigError('"moduleDepth" must be a positive number');
    cfg.moduleDepth = raw.moduleDepth;
  }
  if (raw.layers !== undefined) {
    if (!Array.isArray(raw.layers)) throw new ConfigError('"layers" must be a list');
    cfg.layers = raw.layers.map((l, i) => toList(l, `layers[${i}]`));
  }
  if (raw.rules !== undefined) {
    if (!Array.isArray(raw.rules)) throw new ConfigError('"rules" must be a list');
    cfg.rules = raw.rules.map((r, i) => {
      const o = r as Record<string, unknown>;
      if (typeof o?.from !== 'string') throw new ConfigError(`rules[${i}].from must be a module name or glob`);
      if (o.deny === undefined && o.allow === undefined) throw new ConfigError(`rules[${i}] needs "deny" or "allow"`);
      const sev = o.severity ?? 'error';
      if (sev !== 'error' && sev !== 'warn') throw new ConfigError(`rules[${i}].severity must be error or warn`);
      return {
        name: typeof o.name === 'string' ? o.name : undefined,
        from: o.from,
        deny: o.deny === undefined ? undefined : toList(o.deny, `rules[${i}].deny`),
        allow: o.allow === undefined ? undefined : toList(o.allow, `rules[${i}].allow`),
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
