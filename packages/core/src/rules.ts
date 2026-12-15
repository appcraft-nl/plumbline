import type { PlumblineConfig, Severity } from './config.js';
import { findCycles, type ModuleGraph } from './graph.js';
import { matchModule } from './modules.js';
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
  /** Modules in the cycle (cycle violations only). */
  cycle?: string[];
  /** File-level imports behind the violation. */
  edges: Edge[];
}

export function layerIndex(config: PlumblineConfig, module: string): number {
  return config.layers.findIndex((layer) => layer.some((p) => matchModule(p, module)));
}

/** Checks one module-level dependency against layers and rules. Edges are attached as evidence. */
export function checkPair(config: PlumblineConfig, from: string, to: string, edges: Edge[] = []): Violation[] {
  if (from === to) return [];
  const out: Violation[] = [];
  const lf = layerIndex(config, from);
  const lt = layerIndex(config, to);
  if (lf !== -1 && lt !== -1) {
    if (lt < lf) {
      out.push({
        kind: 'layer', severity: 'error', from, to, edges,
        message: `${from} (layer ${lf + 1}) depends on ${to} (layer ${lt + 1}), but layers may only depend on layers below them`,
      });
    } else if (lt === lf) {
      out.push({
        kind: 'layer', severity: 'error', from, to, edges,
        message: `${from} and ${to} are siblings in layer ${lf + 1} and must not depend on each other`,
      });
    }
  }
  for (const rule of config.rules) {
    if (!matchModule(rule.from, from)) continue;
    const denied = rule.deny?.some((p) => matchModule(p, to)) ?? false;
    const notAllowed = rule.allow ? !rule.allow.some((p) => matchModule(p, to)) : false;
    if (denied || notAllowed) {
      const label = rule.name ?? (denied ? `${rule.from} must not depend on ${rule.deny!.join(', ')}` : `${rule.from} may only depend on ${rule.allow!.join(', ')}`);
      out.push({
        kind: 'rule', severity: rule.severity ?? 'error', from, to, edges, reason: rule.reason,
        message: `${from} depends on ${to}, which breaks the rule "${label}"`,
      });
    }
  }
  return out;
}

/** Every layer, rule and cycle violation in the graph. */
export function checkGraph(graph: ModuleGraph, config: PlumblineConfig): Violation[] {
  const out: Violation[] = [];
  for (const [from, row] of graph.deps) for (const [to, edges] of row) out.push(...checkPair(config, from, to, edges));
  if (config.cycles !== 'off') {
    for (const cycle of findCycles(graph)) {
      const edges: Edge[] = [];
      for (const a of cycle) for (const b of cycle) edges.push(...(graph.deps.get(a)?.get(b) ?? []));
      out.push({
        kind: 'cycle', severity: config.cycles, from: cycle[0]!, to: cycle[0]!, cycle, edges,
        message: `dependency cycle between ${cycle.join(', ')}`,
      });
    }
  }
  return out;
}

/** Shortest dependency path from one module to another, or undefined. */
export function findPath(graph: ModuleGraph, from: string, to: string): string[] | undefined {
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
