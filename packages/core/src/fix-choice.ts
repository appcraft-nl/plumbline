// Chooses the fix for a dependency that must go, from what the code says about each name that crosses it (see
// `nameSignals`), so that the agent carries out a decision instead of making one. First match wins, per name:
//   1. a type: move it down (to the importer, or a path both may depend on when its own side uses it too);
//   2. a value that reaches I/O: invert the dependency (I/O stays above; checked before any value moves);
//   3. a value whose file needs nothing else of its path: move it into the importer, or, when others use it too,
//      demote it to a path both may depend on;
//   4. a value whose file imports from both sides: it cannot move into the importer, so escalate the importer's code
//      that uses it into a layer above both;
//   5. a value whose file needs a few files of its path that nothing ties to the rest: split those files out;
//   6. otherwise a design decision, as when the two paths import each other heavily: ask, and never suggest a merge.
import type { PlumblineConfig } from './config.js';
import { weight, type ModuleGraph } from './graph.js';
import { layerGroup, layerIndex } from './modules.js';
import type { Edge } from './project.js';
import { permitsPair } from './pair-policy.js';
import { inIoFolder, nameSignals, reachesIo, type NameSignals } from './signals.js';

/** The techniques in the order they are tried; a dependency with several names takes the latest its names need. */
export const TECHNIQUES = ['move-types', 'move', 'demote', 'invert', 'escalate', 'split', 'design-decision'] as const;
export type Technique = (typeof TECHNIQUES)[number];

/** How sure the choice is: `high` when the code settles it, `low` when it rests on weaker signals, `none` for a person to decide. */
export type Confidence = 'high' | 'low' | 'none';
const CONFIDENCE: Confidence[] = ['none', 'low', 'high'];

/** Import statements each way from which two paths are too entangled to choose a fix for. */
export const HEAVY_COUPLING = 5;

export interface NameFix {
  technique: Technique;
  confidence: Confidence;
  /**
   * Where the code goes: the importer (move, move types), a path both may depend on (demote, split), the layer above
   * both (escalate), or where the interface is declared (invert). Undefined when no declared path fits.
   */
  target?: string;
  signals: NameSignals;
  /** Escalate: the importer's files that use the name, which go up. Split: the files to move out, its own first. */
  files?: string[];
  /** Move, when only imports are known: where it goes instead if its own side turns out to use it. */
  ifShared?: string;
  /** Move types, design decision: the files of its own path the name's file needs. */
  needs?: string[];
}

export interface FixChoice {
  technique: Technique;
  confidence: Confidence;
  /** The target of the names that take `technique`. */
  target?: string;
  /** One verdict per name crossing the dependency, in the order the imports name them; empty for heavy coupling. */
  names: NameFix[];
  /** Design decision by heavy coupling: import statements from `from` to `to`, and back. */
  heavy?: [there: number, back: number];
}

/** A dependency between two architecture paths, with the imports behind it. */
export interface Dependency {
  from: string;
  to: string;
  edges: Edge[];
}

/**
 * The fix for a dependency that must go. Undefined when there are no imports to go by (a planned import) or the graph
 * does not carry its files; the caller then leaves the choice to the agent.
 */
export function chooseFix(graph: ModuleGraph, config: PlumblineConfig, dep: Dependency): FixChoice | undefined {
  if (!graph.files || !dep.edges.length) return undefined;
  const there = weight(dep.edges);
  const back = weight(graph.deps.get(dep.to)?.get(dep.from) ?? []);
  if (there >= HEAVY_COUPLING && back >= HEAVY_COUPLING) return { technique: 'design-decision', confidence: 'none', names: [], heavy: [there, back] };
  const signals = nameSignals(graph, config, dep.edges);
  if (!signals.length) return undefined;
  const names = signals.map((s) => decide(graph, config, dep, s));
  const { technique, confidence } = combine(names);
  const target = names.find((n) => n.technique === technique)!.target;
  return { technique, confidence, ...(target ? { target } : {}), names };
}

/** What several verdicts come to together: the latest technique in the order, and the lowest confidence. */
export function combine(verdicts: Pick<FixChoice, 'technique' | 'confidence'>[]): Pick<FixChoice, 'technique' | 'confidence'> {
  return {
    technique: TECHNIQUES[Math.max(...verdicts.map((v) => TECHNIQUES.indexOf(v.technique)))]!,
    confidence: CONFIDENCE[Math.min(...verdicts.map((v) => CONFIDENCE.indexOf(v.confidence)))]!,
  };
}

function decide(graph: ModuleGraph, config: PlumblineConfig, { from, to }: Dependency, s: NameSignals): NameFix {
  const files = graph.files!;
  const moduleOf = (file: string) => files.get(file)?.module;
  const ownSide = s.imports.filter((f) => moduleOf(f) === to);
  const shared = s.usedInFile || s.users.some((u) => moduleOf(u) !== from);
  const consumers = [from, to, ...s.users.flatMap(user => {
    const module = moduleOf(user);
    return module ? [module] : [];
  })];
  const lower = sharedBelow(config, from, to, consumers);
  const fix = (technique: Technique, confidence: Confidence, target: string | undefined, extra: Partial<NameFix> = {}): NameFix =>
    ({ technique, confidence, ...(target ? { target } : {}), signals: s, ...extra });
  if (s.kind === 'type') {
    return fix('move-types', ownSide.length || (shared && !lower) ? 'low' : 'high', shared ? lower : from, ownSide.length ? { needs: ownSide } : {});
  }
  if (s.io) return fix('invert', s.io.byPath ? 'low' : 'high', from);
  if (!ownSide.length) {
    if (shared) return fix('demote', lower && !s.importsOnly ? 'high' : 'low', lower);
    return s.importsOnly ? fix('move', 'low', from, lower ? { ifShared: lower } : {}) : fix('move', 'high', from);
  }
  if (s.imports.some((f) => moduleOf(f) === from)) {
    const users = s.users.filter((u) => moduleOf(u) === from);
    // Sure only when nothing else in the importer's path needs the code that goes up.
    const needed = [...files.values()].some((f) => f.module === from && !users.includes(f.path) && f.edges.some((e) => users.includes(e.to)));
    return fix('escalate', users.length && !needed ? 'high' : 'low', layerAbove(config, from, to), { files: users });
  }
  const cluster = closure(graph, s.file, to);
  const size = graph.sizes.get(to) ?? 0;
  if (cluster.length * 2 <= size && !cluster.some((f) => reachesIo(files, config, f))) return fix('split', 'low', lower, { files: cluster });
  return fix('design-decision', 'none', undefined, { needs: cluster.slice(1) });
}

/** A file and the files of its own path it imports, directly or not, in the order they are found. */
function closure(graph: ModuleGraph, file: string, path: string): string[] {
  const seen = new Set([file]);
  for (const current of seen) {
    for (const { to } of graph.files!.get(current)?.edges ?? []) {
      if (graph.files!.get(to)?.module === path) seen.add(to);
    }
  }
  return [...seen];
}

/**
 * A declared path both may depend on: `from` itself when `to` is above it, else the nearest layer below both that is
 * one path, since code that others share belongs to no single sibling; siblings only without one. Undefined outside the layers, below the lowest, or for paths of
 * two groups.
 */
export function sharedBelow(config: PlumblineConfig, from: string, to: string, consumers = [from, to]): string | undefined {
  const lf = layerIndex(config, from);
  const lt = layerIndex(config, to);
  if (lf === -1 || lt === -1) return undefined;
  const { start, end } = layerGroup(config, lf);
  if (lt < start || lt >= end) return undefined;
  const permitted = (target: string) => consumers.every(consumer => permitsPair(config, consumer, target));
  if (lt < lf && permitted(from)) return from;
  const below = config.layers.slice(Math.max(lf, lt) + 1, end).filter((layer) => layer.some(permitted));
  const target = below.find((layer) => layer.length === 1) ?? below[0];
  return target?.filter(permitted).join(' or ');
}

/**
 * The nearest layer above both paths that holds no adapters (an I/O folder such as `src/infra`): the
 * code that uses both goes there, and so does the wiring of an inverted dependency. Undefined when one path is outside
 * the layers, the paths are of two groups, or no layer above qualifies.
 */
export function layerAbove(config: PlumblineConfig, from: string, to: string): string | undefined {
  const lf = layerIndex(config, from);
  const lt = layerIndex(config, to);
  if (lf === -1 || lt === -1) return undefined;
  const { start, end } = layerGroup(config, lf);
  if (lt < start || lt >= end) return undefined;
  for (const layer of config.layers.slice(start, Math.min(lf, lt)).reverse()) {
    const paths = layer.filter((p) => !inIoFolder(p));
    if (paths.length) return paths.join(' or ');
  }
  return undefined;
}
