// Which folders get a Plumbline project. No `vscode` import, so it can be unit-tested.
import { dirname } from 'node:path';
import { CONFIG_FILES, relativeInside } from '@plumbline/core';

/** A glob that matches every architecture file name, at any depth. */
export const CONFIG_GLOB = `**/{${CONFIG_FILES.join(',')}}`;

/**
 * The project roots for a workspace: a workspace folder with an architecture file at its top is one root (its own
 * `exclude` decides what nested folders belong to it). A folder without one gets a root per nested architecture file,
 * for monorepos that keep one per package; nested files inside such a root are left to it.
 */
export function pickRoots(folders: readonly string[], configFiles: readonly string[]): string[] {
  const dirs = [...new Set(configFiles.map((f) => dirname(f)))].sort((a, b) => a.length - b.length || a.localeCompare(b));
  const roots: string[] = [];
  for (const folder of folders) {
    const inside = dirs.filter((d) => relativeInside(folder, d) !== undefined);
    for (const dir of inside) if (!roots.some((r) => relativeInside(r, dir) !== undefined)) roots.push(dir);
  }
  return roots;
}
