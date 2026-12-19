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
