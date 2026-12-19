import type { PlumblineConfig, Rule, Severity } from './config.js';
import { cycleBreaks, findCycles, type ModuleGraph } from './graph.js';
import { covers, layerIndex, moduleOf } from './modules.js';
import type { Edge } from './project.js';

export interface Violation {
  kind: 'layer' | 'rule' | 'cycle';
  severity: Severity;
  /** For layer and rule violations: the offending dependency. For cycles: the first module of the cycle. */
  from: string;
  to: string;
  message: string;
  /** Why the rule exists, from the architecture file. */
  reason?: string;
  /** How to resolve the violation, naming the paths involved. */
  fix: string;
  /** Modules in the cycle (cycle violations only). */
  cycle?: string[];
  /** Cycle violations: a closed path through the first dependency in `breakAt`, ending where it starts. */
  loop?: string[];
  /** Cycle violations: the dependencies to remove to break the cycle, with their imports. */
  breakAt?: CycleBreak[];
  /** File-level imports behind the violation. */
  edges: Edge[];
}

export interface CycleBreak {
  from: string;
  to: string;
  edges: Edge[];
}

function denies(rule: Rule, to: string): boolean {
  return rule.deny?.some((p) => covers(p, to)) ?? false;
}

function forbids(rule: Rule, to: string): boolean {
  return denies(rule, to) || (rule.allow !== undefined && !rule.allow.some((p) => covers(p, to)));
}

/** Rules whose prohibited pairs are already covered by layers among the scanned paths. */
export function ruleHints(graph: ModuleGraph, config: PlumblineConfig): string[] {
  if (!config.layers.length) return [];
  const paths = graph.modules.map((path) => ({ path, layer: layerIndex(config, path) }));
  return config.rules.flatMap((rule, index) => {
    const sources = paths.filter(({ path }) => covers(rule.from, path));
    const targets = paths.filter(({ path }) => forbids(rule, path));
    let redundant = false;
    for (const from of sources) {
      for (const to of targets) {
        if (from.path === to.path) continue;
        if (from.layer < 0 || to.layer < 0 || to.layer > from.layer) return [];
        redundant = true;
      }
    }
    return redundant ? [`Rule ${index + 1} (${rule.name ?? rule.from}) is already covered by the layers for scanned paths.`] : [];
  });
}

/**
 * Checks one module-level dependency against layers and rules. Edges are attached as evidence. `through` names the
 * pass-through files the dependency only goes through (by default those of its edges when every edge has `via`):
 * then the fix is to stop re-exporting, not to reach `to` some other way.
 */
export function checkPair(config: PlumblineConfig, from: string, to: string, edges: Edge[] = [], through = passThroughFiles(edges)): Violation[] {
  if (from === to) return [];
  const out = checkLayersAndRules(config, from, to, edges);
  if (!through.length) return out;
  const via = moduleOfFiles(config, through);
  const fix = `${through.join(', ')} only re-export${through.length === 1 ? 's' : ''} from ${to}, so importing ${through.length === 1 ? 'it' : 'them'} `
    + `counts as importing ${to}: give ${via} code of its own for what ${from} needs, or import from a path the rules permit.`;
  return out.map((v) => ({ ...v, fix }));
}

const passThroughFiles = (edges: Edge[]) =>
  edges.length && edges.every((e) => e.via) ? [...new Set(edges.map((e) => e.via![0]!))].sort() : [];

const moduleOfFiles = (config: PlumblineConfig, files: string[]) => [...new Set(files.map((f) => moduleOf(f, config)))].join(' and ');

function checkLayersAndRules(config: PlumblineConfig, from: string, to: string, edges: Edge[]): Violation[] {
  const out: Violation[] = [];
  const lf = layerIndex(config, from);
  const lt = layerIndex(config, to);
  if (lf !== -1 && lt !== -1) {
    const lower = lf < config.layers.length - 1;
    if (lt < lf) {
      out.push({
        kind: 'layer', severity: 'error', from, to, edges,
        message: `${from} (layer ${lf + 1}) depends on ${to} (layer ${lt + 1}), but layers may only depend on layers below them`,
        fix: `Keep ${from} independent of ${to}: move what it uses from ${to} into ${from}${lower ? ' or a lower layer' : ''}, `
          + `or invert the dependency (declare an interface in ${from} and implement it in ${to}).`,
      });
    } else if (lt === lf) {
      out.push({
        kind: 'layer', severity: 'error', from, to, edges,
        message: `${from} and ${to} are siblings in layer ${lf + 1} and must not depend on each other`,
        fix: `Keep ${from} and ${to} independent: move what ${from} uses from ${to} into ${lower ? 'a lower layer' : 'a new layer below them'}, `
          + 'or let a higher layer combine the two.',
      });
    }
  }
  for (const rule of config.rules) {
    if (!covers(rule.from, from)) continue;
    if (forbids(rule, to)) {
      const denied = denies(rule, to);
      const label = rule.name ?? (denied ? `${rule.from} must not depend on ${rule.deny!.join(', ')}` : `${rule.from} may only depend on ${rule.allow!.join(', ')}`);
      out.push({
        kind: 'rule', severity: rule.severity ?? 'error', from, to, edges, reason: rule.reason,
        message: `${from} depends on ${to}, which breaks the rule "${label}"`,
        fix: denied
          ? `Reach what ${from} needs from ${to} through a path the rule permits, or move that code out of ${to} to a path ${from} may use.`
          : `Reach ${to} through ${rule.allow!.join(' or ')} instead of importing it from ${from} directly.`,
      });
    }
  }
  return out;
}

/** Where to break a cycle of architecture paths, and a loop through the first break that shows why it is one. */
export function explainCycle(graph: ModuleGraph, config: PlumblineConfig, cycle: string[]): { loop: string[]; breakAt: CycleBreak[] } {
  const breakAt = cycleBreaks(graph, cycle, (path) => {
    const index = layerIndex(config, path);
    return index === -1 ? Infinity : index;
  }).map(([from, to]) => ({ from, to, edges: graph.deps.get(from)!.get(to)! }));
  const first = breakAt[0]!;
  return { loop: [first.from, ...findPath(graph, first.to, first.from)!], breakAt };
}

/** Every layer, rule and cycle violation in the graph. */
export function checkGraph(graph: ModuleGraph, config: PlumblineConfig): Violation[] {
  const out: Violation[] = [];
  const pairs = new Map<string, Map<string, Edge[]>>();
  for (const map of [graph.deps, graph.forwarded ?? new Map<string, Map<string, Edge[]>>()]) {
    for (const [from, row] of map) {
      const merged = pairs.get(from) ?? new Map<string, Edge[]>();
      pairs.set(from, merged);
      for (const [to, edges] of row) merged.set(to, [...(merged.get(to) ?? []), ...edges]);
    }
  }
  for (const [from, row] of pairs) for (const [to, edges] of row) out.push(...checkPair(config, from, to, edges));
  if (config.cycles !== 'off') {
    for (const cycle of findCycles(graph)) {
      const edges: Edge[] = [];
      for (const a of cycle) for (const b of cycle) edges.push(...(graph.deps.get(a)?.get(b) ?? []));
      const { loop, breakAt } = explainCycle(graph, config, cycle);
      const remove = breakAt.map((b) => `${b.from} → ${b.to}`).join(' and ');
      out.push({
        kind: 'cycle', severity: config.cycles, from: cycle[0]!, to: cycle[0]!, cycle, loop, breakAt, edges,
        message: `dependency cycle between ${cycle.join(', ')}; remove ${remove} to break it`,
        fix: breakAt.map((b) => `Remove ${b.from} → ${b.to}: move what ${b.from} uses from ${b.to} into ${b.from} or a path both may depend on, `
          + `or invert it (an interface in ${b.from}, implemented in ${b.to}).`).join(' '),
      });
    }
  }
  return out;
}

/** Shortest dependency path from one module to another, or undefined. */
export function findPath(graph: Pick<ModuleGraph, 'deps'>, from: string, to: string): string[] | undefined {
  const prev = new Map<string, string | null>([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const m = queue.shift()!;
    if (m === to) {
      const path: string[] = [];
      for (let c: string | null = m; c !== null; c = prev.get(c)!) path.unshift(c);
      return path;
    }
    for (const n of graph.deps.get(m)?.keys() ?? []) {
      if (!prev.has(n)) {
        prev.set(n, m);
        queue.push(n);
      }
    }
  }
  return undefined;
}
