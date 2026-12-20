import type { PlumblineConfig } from './config.js';
import { layerIndex } from './modules.js';
import type { Edge, FileFacts, Project } from './project.js';

/** Module-level dependency graph with the file-level edges behind each module pair. */
export interface ModuleGraph {
  modules: string[];
  /** from module -> to module -> edges (file-level evidence). Self-dependencies are left out. */
  deps: Map<string, Map<string, Edge[]>>;
  /**
   * Dependencies that imports carry on through re-exports, as edges with `via`: an import of a pass-through file to
   * everything it re-exports, an import of names to the files that define them. Rules hold for these as for `deps`;
   * the matrix and cycles go by `deps` alone. Pairs equal to the import's own (the re-export stays in the imported
   * path) are left out.
   */
  forwarded?: Map<string, Map<string, Edge[]>>;
  /** Number of files per module. */
  sizes: Map<string, number>;
  /** The project's files the graph was built from, for what fixes need to know about names (see `nameSignals`). */
  files?: ReadonlyMap<string, FileFacts>;
}

export function buildModuleGraph(project: Project): ModuleGraph {
  const sizes = new Map<string, number>();
  const deps = new Map<string, Map<string, Edge[]>>();
  const forwarded = new Map<string, Map<string, Edge[]>>();
  for (const f of project.files.values()) {
    sizes.set(f.module, (sizes.get(f.module) ?? 0) + 1);
    for (const e of f.edges) {
      const to = project.moduleOf(e.to);
      if (to !== f.module) add(deps, f.module, to, e);
      const ends = project.files.get(e.to)?.passThrough
        ? reexported(project, e.to).map(({ file, via }) => ({ ...e, to: file, via: [e.to, ...via] }))
        : namesReexported(project, e);
      for (const edge of ends) {
        const end = project.moduleOf(edge.to);
        if (end !== f.module && end !== to) add(forwarded, f.module, end, edge);
      }
    }
  }
  return { modules: [...sizes.keys()].sort(), deps, sizes, forwarded, files: project.files };
}

function add(map: Map<string, Map<string, Edge[]>>, from: string, to: string, edge: Edge): void {
  let row = map.get(from);
  if (!row) map.set(from, (row = new Map()));
  let list = row.get(to);
  if (!list) row.set(to, (list = []));
  list.push(edge);
}

/**
 * The files a pass-through file forwards its importers to: what it re-exports, followed through further pass-through
 * files (each once, so re-export cycles end). `via` lists the pass-through files after the first one, in order.
 */
export function reexported(project: Project, passThrough: string): { file: string; via: string[] }[] {
  const out = new Map<string, string[]>();
  const seen = new Set([passThrough]);
  const visit = (path: string, via: string[]) => {
    for (const { to, reexport } of project.files.get(path)?.edges ?? []) {
      if (!reexport || seen.has(to)) continue;
      seen.add(to);
      if (project.files.get(to)?.passThrough) visit(to, [...via, to]);
      else out.set(to, via);
    }
  };
  visit(passThrough, []);
  return [...out].map(([file, via]) => ({ file, via }));
}

/** Where a name a file exports comes from: the file that defines it, and the files it is re-exported through. */
export interface NameOrigin {
  file: string;
  /** The name as that file exports it (`*`: the whole file, re-exported as a namespace). */
  name: string;
  /** The files that re-export it, starting with the one asked about. */
  via: string[];
}

/**
 * Follows a name a file exports to where it is defined: through `export { a } from`, an import exported again, and
 * `export *` from files that export it. Undefined when the file defines it itself or the name is not found.
 */
export function nameOrigin(project: { files: ReadonlyMap<string, FileFacts> }, file: string, name: string): NameOrigin | undefined {
  const seen = new Set<string>();
  const follow = (path: string, name: string, via: string[]): NameOrigin | undefined => {
    const key = `${path}\0${name}`;
    const facts = project.files.get(path);
    if (!facts || seen.has(key)) return undefined;
    seen.add(key);
    for (const e of facts.edges) {
      const pair = e.reexportAs?.find(([as]) => as === name);
      if (!pair) continue;
      const next = [...via, path];
      return (pair[1] === '*' ? undefined : follow(e.to, pair[1], next)) ?? { file: e.to, name: pair[1], via: next };
    }
    if (facts.exports.includes(name)) return undefined;
    for (const e of facts.edges) {
      if (!e.reexport || e.reexportAs || !e.names?.includes('*')) continue;
      const next = [...via, path];
      const found = follow(e.to, name, next) ?? (project.files.get(e.to)?.exports.includes(name) ? { file: e.to, name, via: next } : undefined);
      if (found) return found;
    }
    return undefined;
  };
  return follow(file, name, []);
}

/** An import's names that its file re-exports from elsewhere, as edges to the files that define them (with `via`). */
function namesReexported(project: Project, edge: Edge): Edge[] {
  const out = new Map<string, Edge>();
  for (const name of edge.names ?? []) {
    if (name === '*') continue;
    const origin = nameOrigin(project, edge.to, name);
    if (!origin) continue;
    const key = [origin.file, ...origin.via].join('\0');
    const types = edge.types?.includes(name) ? [origin.name] : [];
    const known = out.get(key);
    if (known) {
      known.names = [...known.names!, origin.name];
      if (types.length) known.types = [...(known.types ?? []), ...types];
    } else out.set(key, { ...edge, to: origin.file, names: [origin.name], via: origin.via, types });
  }
  return [...out.values()].map(({ reexportAs: _, forwardedAs: __, types, ...e }) => (types?.length ? { ...e, types } : e));
}

/** Cell weight: number of distinct import statements from the row module into the column module. */
export function weight(edges: Edge[]): number {
  return new Set(edges.map((e) => `${e.from}:${e.line}:${e.specifier}`)).size;
}

/** Strongly connected components (Tarjan). Components with more than one module are cycles. */
type Adjacency = Pick<ModuleGraph, 'modules' | 'deps'>;

export function stronglyConnected(graph: Adjacency): string[][] {
  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  const strong = (v: string) => {
    idx.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of graph.deps.get(v)?.keys() ?? []) {
      if (!idx.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v)!, idx.get(w)!));
      }
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      out.push(comp.sort());
    }
  };
  for (const m of graph.modules) if (!idx.has(m)) strong(m);
  return out;
}

export function findCycles(graph: Adjacency): string[][] {
  return stronglyConnected(graph).filter((c) => c.length > 1);
}

/**
 * Orders modules so that, where possible, every dependency points from a row to a column
 * further right: users first, the things they use last. Declared layers win over inferred order.
 */
export function orderModules(graph: ModuleGraph, config: PlumblineConfig): string[] {
  return orderPaths(graph, (path) => {
    const index = layerIndex(config, path);
    return index === -1 ? Infinity : index;
  });
}

export function orderPaths(graph: Adjacency, layerOf: (path: string) => number): string[] {
  const layers = new Map(graph.modules.map((path) => [path, layerOf(path)]));
  // Cross-layer edges cannot change ordering. Ignore them when ranking nodes of equal priority.
  const deps: Adjacency['deps'] = new Map();
  for (const [from, row] of graph.deps) {
    const peers = new Map([...row].filter(([to]) => layers.get(from) === layers.get(to)));
    if (peers.size) deps.set(from, peers);
  }
  const comps = stronglyConnected({ modules: graph.modules, deps });
  const compOf = new Map<string, number>();
  comps.forEach((c, i) => c.forEach((m) => compOf.set(m, i)));
  // Topological order of the condensation, dependents first (Kahn on in-degree).
  const indeg = new Array<number>(comps.length).fill(0);
  const succ = comps.map(() => new Set<number>());
  for (const [from, row] of deps) {
    for (const to of row.keys()) {
      const a = compOf.get(from)!;
      const b = compOf.get(to)!;
      if (a !== b && !succ[a]!.has(b)) {
        succ[a]!.add(b);
        indeg[b]!++;
      }
    }
  }
  const name = (i: number) => comps[i]![0]!;
  const ready = comps.map((_, i) => i).filter((i) => indeg[i] === 0);
  const topo = new Map<string, number>();
  let pos = 0;
  while (ready.length) {
    ready.sort((a, b) => name(a).localeCompare(name(b)));
    const i = ready.shift()!;
    for (const m of comps[i]!) topo.set(m, pos++);
    for (const j of succ[i]!) if (--indeg[j]! === 0) ready.push(j);
  }
  return [...graph.modules].sort((a, b) => layers.get(a)! - layers.get(b)! || topo.get(a)! - topo.get(b)!);
}

/**
 * Dependencies to remove so that a cycle's paths no longer loop: first those that point against the layers
 * (to the same layer or one above), then those with the fewest imports. Greedy, so the set is small but not always minimal.
 * `layerOf` is as for `orderPaths`: Infinity for paths outside the layers.
 */
export function cycleBreaks(graph: Adjacency, cycle: string[], layerOf: (path: string) => number): [string, string][] {
  const members = new Set(cycle);
  const against = (from: string, to: string) => layerOf(to) <= layerOf(from) && layerOf(from) !== Infinity;
  const candidates = cycle.flatMap((from) => [...(graph.deps.get(from) ?? [])]
    .filter(([to]) => members.has(to))
    .map(([to, edges]) => ({ from, to, edges, against: against(from, to), weight: weight(edges) })))
    .sort((a, b) => Number(b.against) - Number(a.against) || a.weight - b.weight);
  const remaining = new Set(candidates);
  const breaks: [string, string][] = [];
  for (;;) {
    const deps: Adjacency['deps'] = new Map();
    for (const { from, to, edges } of remaining) deps.set(from, (deps.get(from) ?? new Map()).set(to, edges));
    const compOf = new Map<string, number>();
    findCycles({ modules: cycle, deps }).forEach((group, i) => group.forEach((path) => compOf.set(path, i)));
    const next = [...remaining].find(({ from, to }) => compOf.has(from) && compOf.get(from) === compOf.get(to));
    if (!next) return breaks;
    remaining.delete(next);
    breaks.push([next.from, next.to]);
  }
}
