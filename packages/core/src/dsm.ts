import type { Severity } from './config.js';
import { buildModuleGraph, cycleBreaks, findCycles, orderPaths, weight, type ModuleGraph } from './graph.js';
import { architectureLayers, layerIndex, layerPosition, responsibilityOf, type ArchitectureLayer } from './modules.js';
import type { Edge, Project } from './project.js';
import { violatesLayer } from './pair-policy.js';
import { checkGraph, findPath, ruleHints, type Violation } from './rules.js';

export interface DsmNode {
  path: string;
  kind: 'folder' | 'file';
  files: number;
  children: DsmNode[];
  /** Its layer's number from the top, of the `group` it belongs to when the architecture file has groups. */
  layer?: number;
  group?: string;
  /** What the architecture file says this path is responsible for, when it declares the path with one. */
  responsibility?: string;
  cyclic?: boolean;
}

/** An import as the matrix shows it; a violation's `Edge`s have the same fields and more. */
export type DsmEdge = Pick<Edge, 'from' | 'to' | 'line'> & Partial<Pick<Edge, 'specifier'>>;

export interface DsmCell {
  /** Project-relative paths of sibling nodes. */
  from: string;
  to: string;
  weight: number;
  violation?: Severity;
  cyclic?: boolean;
  /** In a sibling cycle: a closed path that starts with this dependency and ends where it starts. */
  loop?: string[];
  /** In a sibling cycle: removing this dependency (with the other ones marked) breaks the cycle. */
  breaksCycle?: boolean;
  /** Every import behind this cell. */
  edges: DsmEdge[];
}

export interface Dsm {
  root: string;
  generatedAt: string;
  nodes: DsmNode[];
  cells: DsmCell[];
  /** Cycles between architecture paths. Sibling cycles in the matrix are marked separately. */
  cycles: string[][];
  violations: Violation[];
  hints: string[];
  /** The architecture's layers, top to bottom, with what each path is responsible for. */
  layers: ArchitectureLayer[];
  stats: { files: number; folders: number; dependencies: number; externalImports: number; errors: number; warnings: number };
}

export function buildDsm(project: Project, graph: ModuleGraph = buildModuleGraph(project)): Dsm {
  const root: DsmNode = { path: '', kind: 'folder', files: 0, children: [] };
  const nodes = new Map<string, DsmNode>([['', root]]);
  const branches = new Map<string, DsmNode[]>();
  let externalImports = 0;
  let dependencies = 0;
  for (const file of project.files.values()) {
    externalImports += file.external.length;
    dependencies += file.edges.length;
    const parts = file.path.split('/');
    const branch = [root];
    for (const [i, part] of parts.entries()) {
      const parent = branch[i]!;
      const path = parent.path ? parent.path + '/' + part : part;
      let node = nodes.get(path);
      if (!node) {
        const index = layerIndex(project.config, path);
        node = { path, kind: i === parts.length - 1 ? 'file' : 'folder', files: 0, children: [] };
        if (index >= 0) Object.assign(node, layerPosition(project.config, index));
        const responsibility = responsibilityOf(project.config, path);
        if (responsibility !== undefined) node.responsibility = responsibility;
        nodes.set(path, node);
        parent.children.push(node);
      }
      node.files++;
      branch.push(node);
    }
    branches.set(file.path, branch);
  }

  // An import belongs to the two branches where its paths diverge.
  const adjacency = new Map<string, Map<string, Edge[]>>();
  for (const edge of project.edges()) {
    if (edge.from === edge.to) continue;
    const from = branches.get(edge.from)!;
    const to = branches.get(edge.to)!;
    let i = 1;
    while (from[i] === to[i]) i++;
    const source = from[i]!.path;
    const target = to[i]!.path;
    let row = adjacency.get(source);
    if (!row) adjacency.set(source, row = new Map());
    let edges = row.get(target);
    if (!edges) row.set(target, edges = []);
    edges.push(edge);
  }

  const violations = checkGraph(graph, project.config);
  // By the import behind each edge: an edge through pass-through files marks the cell of the import that starts it.
  const importKey = (e: Edge) => `${e.from}:${e.line}:${e.specifier}:${e.via?.[0] ?? e.to}`;
  const severityByImport = new Map<string, Severity>();
  for (const violation of violations) {
    for (const edge of violation.edges) {
      const key = importKey(edge);
      if (severityByImport.get(key) !== 'error') severityByImport.set(key, violation.severity);
    }
  }

  const cells: DsmCell[] = [];
  function orderChildren(parent: DsmNode): number {
    const index = layerIndex(project.config, parent.path);
    let layer = index === -1 ? Infinity : index;
    if (!parent.children.length) return layer;
    const ranks = new Map<string, number>();
    const siblingGraph = { modules: parent.children.map((node) => node.path), deps: new Map<string, Map<string, Edge[]>>() };
    for (const child of parent.children) {
      const rank = orderChildren(child);
      ranks.set(child.path, rank);
      layer = Math.min(layer, rank);
      const row = adjacency.get(child.path);
      if (row) siblingGraph.deps.set(child.path, row);
    }
    parent.children = orderPaths(siblingGraph, (path) => ranks.get(path)!).map((path) => nodes.get(path)!);
    const layerOf = (path: string) => (ranks.get(path) === Infinity ? -1 : ranks.get(path)!);
    const against = (from: string, to: string) => violatesLayer(project.config, layerOf(from), layerOf(to));
    const cycleOf = new Map<string, number>();
    const breaks = new Set<string>();
    findCycles(siblingGraph).forEach((group, i) => {
      for (const path of group) {
        cycleOf.set(path, i);
        nodes.get(path)!.cyclic = true;
      }
      for (const pair of cycleBreaks(siblingGraph, group, against)) breaks.add(JSON.stringify(pair));
    });
    for (const child of parent.children) {
      for (const [to, edges] of siblingGraph.deps.get(child.path) ?? []) {
        let severity: Severity | undefined;
        for (const edge of edges) {
          severity = severityByImport.get(importKey(edge)) ?? severity;
          if (severity === 'error') break;
        }
        const cyclic = cycleOf.has(child.path) && cycleOf.get(child.path) === cycleOf.get(to);
        cells.push({
          from: child.path, to, weight: weight(edges),
          ...(severity ? { violation: severity } : {}),
          ...(cyclic ? { cyclic: true, loop: [child.path, ...findPath(siblingGraph, to, child.path)!] } : {}),
          ...(breaks.has(JSON.stringify([child.path, to])) ? { breaksCycle: true } : {}),
          edges: edges.map(({ from, to, line, specifier }) => ({ from, to, line, specifier })),
        });
      }
    }
    return layer;
  }
  orderChildren(root);
  return {
    root: project.root,
    generatedAt: new Date().toISOString(),
    nodes: root.children,
    cells,
    cycles: findCycles(graph),
    violations,
    hints: ruleHints(graph, project.config),
    layers: architectureLayers(project.config),
    stats: {
      files: project.files.size, folders: nodes.size - project.files.size - 1, dependencies, externalImports,
      errors: violations.filter((v) => v.severity === 'error').length,
      warnings: violations.filter((v) => v.severity === 'warn').length,
    },
  };
}
