// Source folders the architecture file says nothing about: their imports are only checked for cycles, so a new folder
// next to the declared ones would otherwise go unnoticed.
import type { PlumblineConfig } from './config.js';
import { covers } from './glob.js';
import { layerIndex } from './modules.js';

/**
 * The topmost folders with source files where nothing is declared: no layer path, and no file a layer or rule covers.
 * A file beside declared paths (`src/index.ts`) or at the top of the project is not reported. None without layers.
 */
export function unlistedFolders(files: Iterable<string>, config: PlumblineConfig): string[] {
  const layered = config.layers.flat();
  if (!layered.length) return [];
  const uncovered: string[] = [];
  const known = new Set(layered.flatMap((path) => [path, ...foldersOf(path)]));
  for (const file of files) {
    if (layerIndex(config, file) < 0 && !config.rules.some((rule) => covers(rule.from, file))) uncovered.push(file);
    else for (const folder of foldersOf(file)) known.add(folder);
  }
  return [...new Set(uncovered.flatMap((file) => foldersOf(file).find((folder) => !known.has(folder)) ?? []))].sort();
}

/** The folders a path is in, from the top down. */
function foldersOf(path: string): string[] {
  const parts = path.split('/');
  return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'));
}

/** What to tell people and agents about an unlisted folder. */
export function describeUnlisted(folder: string): string {
  return `${folder} is in no layer, so its dependencies are not checked: add it to "layers" with its responsibility, or to "exclude"`;
}
