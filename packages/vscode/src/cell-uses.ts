// A cell's weight in uses (uses.ts counts them per file). No `vscode` import, so it can be unit-tested.

/** Per importing file: how many references it makes into one target file. */
export type UsesOf = ReadonlyMap<string, number>;

/**
 * The references from each importing file into each file it imports, summed over the cell's imports; undefined if no
 * target file had language server data. A pair of files counts once, however many imports join them.
 */
export async function cellUses(
  usesOf: (target: string) => Promise<UsesOf | undefined>,
  edges: readonly { from: string; to: string }[],
): Promise<number | undefined> {
  const pairs = new Map<string, Set<string>>();
  for (const e of edges) {
    let froms = pairs.get(e.to);
    if (!froms) pairs.set(e.to, (froms = new Set()));
    froms.add(e.from);
  }
  let total: number | undefined;
  for (const [to, froms] of pairs) {
    const uses = await usesOf(to);
    if (!uses) continue;
    total ??= 0;
    for (const from of froms) total += uses.get(from) ?? 0;
  }
  return total;
}

/**
 * The imports behind the matrix cell from `from` to `to`: a sibling cell's own, or for any other two paths in view (the
 * page builds those cells itself), the imports of every cell from a file in `from` to a file in `to`.
 */
export function edgesBetween<E extends { from: string; to: string }>(
  cells: readonly { from: string; to: string; edges: readonly E[] }[],
  from: string,
  to: string,
): E[] {
  const own = cells.find((c) => c.from === from && c.to === to);
  if (own) return [...own.edges];
  const inside = (path: string, file: string) => file === path || file.startsWith(`${path}/`);
  return cells.flatMap((c) => c.edges.filter((e) => inside(from, e.from) && inside(to, e.to)));
}
