import type { PlumblineConfig } from './config.js';
import { hasGlob, matchGlob } from './glob.js';

export const ROOT_MODULE = '(root)';

function matchesPath(pattern: string, file: string): boolean {
  if (pattern === '.') return true;
  if (hasGlob(pattern)) return matchGlob(pattern, file) || matchGlob(`${pattern}/**`, file);
  return file === pattern || file.startsWith(`${pattern}/`);
}

/** The module a project-relative file belongs to. */
export function moduleOf(file: string, config: PlumblineConfig): string {
  for (const [name, patterns] of Object.entries(config.modules)) {
    if (patterns.some((p) => matchesPath(p, file))) return name;
  }
  const dirs = file.split('/').slice(0, -1);
  if (dirs.length === 0) return ROOT_MODULE;
  return dirs.slice(0, config.moduleDepth).join('/');
}

/** Whether a module name matches a rule pattern (exact name or glob over names). */
export function matchModule(pattern: string, module: string): boolean {
  return hasGlob(pattern) ? matchGlob(pattern, module) : pattern === module;
}

export function isIncluded(file: string, config: PlumblineConfig): boolean {
  if (!config.include.some((inc) => matchesPath(inc, file))) return false;
  return !config.exclude.some((g) => matchGlob(g, file));
}
