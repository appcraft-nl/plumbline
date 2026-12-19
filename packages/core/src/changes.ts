// Which violations a change introduced, given the lines it added: those are for whoever made the change to fix, the
// others were there before and only to report. Reading the changes (from Git) is up to the caller.
import type { Edge } from './project.js';

/** Lines added since the last commit, by project-relative file; `all` for a file the last commit does not have. */
export type Changes = ReadonlyMap<string, ReadonlySet<number> | 'all'>;

/** Introduced: some of its imports were added since the last commit. Existing: it was there at that commit. */
export type Origin = 'introduced' | 'existing';

/** The change added the import: its line is new, or it goes through a changed file that re-exports what it imports. */
export function introducedBy(changes: Changes, edge: Pick<Edge, 'from' | 'line' | 'via'>): boolean {
  const lines = changes.get(edge.from);
  return lines === 'all' || !!lines?.has(edge.line) || !!edge.via?.some((file) => changes.has(file));
}

/**
 * Marks a violation (or look-alike) with its origin, and an introduced one with the imports the change added. A
 * change to one of `files` also introduces it (a look-alike's copy). Without changes to compare with, nothing is marked.
 */
export function markOrigin<T extends { edges: Edge[] }>(item: T, changes: Changes | undefined, files: string[] = []):
  T & { origin?: Origin; introducedEdges?: Edge[] } {
  if (!changes) return item;
  const introducedEdges = item.edges.filter((edge) => introducedBy(changes, edge));
  if (introducedEdges.length) return { ...item, origin: 'introduced', introducedEdges };
  return { ...item, origin: files.some((file) => changes.has(file)) ? 'introduced' : 'existing' };
}
