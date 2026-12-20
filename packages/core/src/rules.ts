import type { PlumblineConfig, Rule, Severity } from './config.js';
import { cycleBreaks, findCycles, type ModuleGraph } from './graph.js';
import { covers, layerIndex } from './modules.js';
import type { Origin } from './changes.js';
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
  /** How to resolve the violation, naming the paths involved and what is used from them when the imports say. */
  fix: string;
  /** What looks like a fix but is not, such as re-exporting the target from an allowed path or copying it there. */
  avoid: string[];
  /** Modules in the cycle (cycle violations only). */
  cycle?: string[];
  /** Cycle violations: a closed path through the first dependency in `breakAt`, ending where it starts. */
  loop?: string[];
  /** Cycle violations: the dependencies to remove to break the cycle, with their imports. */
  breakAt?: CycleBreak[];
  /**
   * Cycle violations: the error-level layer or rule violations whose dependencies are all of `breakAt`, so that fixing
   * them breaks the cycle. Left out when some dependency to remove breaks no layer or rule.
   */
  causedBy?: ViolationRef[];
  /** File-level imports behind the violation. */
  edges: Edge[];
  /** Whether uncommitted changes introduced it (see `markOrigin`); left out when there is nothing to compare with. */
  origin?: Origin;
  /** For an introduced violation: the imports among `edges` that the changes added. */
  introducedEdges?: Edge[];
}

/** Names a layer or rule violation by its kind and dependency. */
export interface ViolationRef {
  kind: 'layer' | 'rule';
  from: string;
  to: string;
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
  const it = describeUse(edges)?.plural ? 'them' : 'it';
  const note = ` ${through.join(' and ')} only pass${through.length === 1 ? 'es' : ''} ${it} on: importing ${it} there counts as importing ${to}.`;
  return out.map((v) => ({ ...v, fix: v.fix + note }));
}

const passThroughFiles = (edges: Edge[]) =>
  edges.length && edges.every((e) => e.via) ? [...new Set(edges.map((e) => e.via![0]!))].sort() : [];

const code = (name: string) => `\`${name}\``;

/**
 * What imports use, for fix texts: the names and the files they come from (`` `a`, `b` from x.ts and y.ts ``), up to
 * three files. Undefined without imports, as when checking a planned import.
 */
function describeUse(edges: Edge[]): { text: string; names: string[]; plural: boolean } | undefined {
  if (!edges.length) return undefined;
  const byFile = new Map<string, Set<string>>();
  for (const e of edges) {
    const names = byFile.get(e.to) ?? new Set<string>();
    byFile.set(e.to, names);
    for (const name of e.names ?? []) if (name && name !== '*') names.add(name);
  }
  const pieces = [...byFile].slice(0, 3).map(([file, names]) => (names.size ? `${[...names].map(code).join(', ')} from ${file}` : file));
  if (byFile.size > 3) pieces.push(`${byFile.size - 3} more files`);
  const names = [...new Set([...byFile.values()].flatMap((n) => [...n]))];
  const text = pieces.length === 1 ? pieces[0]! : `${pieces.slice(0, -1).join(', ')} and ${pieces.at(-1)}`;
  return { text, names, plural: names.length > 1 || byFile.size > 1 };
}

const configName = (config: PlumblineConfig) => config.path?.split(/[\\/]/).pop() ?? 'architecture.yml';
const ANOTHER_SPECIFIER = 'importing the same file by another path or alias: Plumbline resolves them all';

/** What not to do about a layer or rule violation: pass the target on from a path `from` may use, or copy it there. */
function avoidDodges(config: PlumblineConfig, edges: Edge[], where = 'another path'): string[] {
  const names = describeUse(edges)?.names ?? [];
  const what = names.length ? names.map(code).join(', ') : 'it';
  return [
    `re-exporting ${what} from ${where}: Plumbline follows re-exports`,
    `copying ${what} into ${where}, or wrapping it there without code of its own`,
    `changing ${configName(config)} to allow the dependency, unless the user asks`,
    ANOTHER_SPECIFIER,
  ];
}

/** Moving code down to make an import local is only a fix for pure code; code that does I/O stays above. */
const avoidMovingIo = (into: string) => `moving code that does I/O (logging, persistence, network) into ${into} to make the import local`;

function avoidCycleDodges(config: PlumblineConfig, into: string): string[] {
  return [
    avoidMovingIo(into),
    'moving the import into a function or a dynamic import(): it is still a dependency',
    'importing it through a re-export in another path',
    `changing ${configName(config)} to silence cycles, unless the user asks`,
    ANOTHER_SPECIFIER,
  ];
}

/**
 * When moving what `from` uses from `to` into `from` fixes the dependency (it is pure), and the inversion otherwise:
 * `from` declares what it needs, `to` implements it, and the layer above both passes the implementation in.
 */
function moveOrInvert(config: PlumblineConfig, from: string, to: string, edges: Edge[], into: string, invert: string): string {
  const use = describeUse(edges);
  const [it, its, is] = use?.plural ? ['them', 'their', 'are'] : ['it', 'its', 'is'];
  const top = Math.min(layerIndex(config, from), layerIndex(config, to));
  const above = top > 0 ? `a layer above both (${config.layers[top - 1]!.join(' or ')})` : 'code that uses both';
  return `If ${use?.text ?? `what ${from} uses from ${to}`} ${is} pure (no I/O, and no imports of ${its} own from ${to} or from packages), `
    + `move ${it} into ${into}. Otherwise ${invert}: declare what ${from} needs in ${from} (an interface or a function type), `
    + `implement it in ${to}, and pass the implementation in from ${above}.`;
}

function checkLayersAndRules(config: PlumblineConfig, from: string, to: string, edges: Edge[]): Violation[] {
  const out: Violation[] = [];
  const use = describeUse(edges);
  const it = use?.plural ? 'them' : 'it';
  const lf = layerIndex(config, from);
  const lt = layerIndex(config, to);
  if (lf !== -1 && lt !== -1) {
    const lower = lf < config.layers.length - 1;
    if (lt < lf) {
      out.push({
        kind: 'layer', severity: 'error', from, to, edges,
        message: `${from} (layer ${lf + 1}) depends on ${to} (layer ${lt + 1}), but layers may only depend on layers below them`,
        fix: `Keep ${from} independent of ${to}. `
          + moveOrInvert(config, from, to, edges, `${from}${lower ? ' or a lower layer' : ''}`, 'invert the dependency'),
        avoid: [avoidMovingIo(from), ...avoidDodges(config, edges)],
      });
    } else if (lt === lf) {
      out.push({
        kind: 'layer', severity: 'error', from, to, edges,
        message: `${from} and ${to} are siblings in layer ${lf + 1} and must not depend on each other`,
        fix: `Keep ${from} and ${to} independent: move ${use?.text ?? `what ${from} uses from ${to}`} into ${lower ? 'a lower layer' : 'a new layer below them'}, `
          + 'or let a higher layer combine the two.',
        avoid: [avoidMovingIo(lower ? 'a lower layer' : 'a new layer below them'), ...avoidDodges(config, edges)],
      });
    }
  }
  const denyFix = () => use
    ? `${from} uses ${use.text}: reach ${it} through a path the rule permits, or move ${it} out of ${to} to a path ${from} may use.`
    : `Reach what ${from} needs from ${to} through a path the rule permits, or move that code out of ${to} to a path ${from} may use.`;
  const allowFix = (allowed: string) => use
    ? `${from} uses ${use.text}: call ${it} from code in ${allowed} that does what ${from} needs, or move ${it} to ${from} if only ${from} needs ${it}.`
    : `Have code in ${allowed} do what ${from} needs from ${to}, instead of importing ${to} from ${from} directly.`;
  for (const rule of config.rules) {
    if (!covers(rule.from, from)) continue;
    if (forbids(rule, to)) {
      const denied = denies(rule, to);
      const label = rule.name ?? (denied ? `${rule.from} must not depend on ${rule.deny!.join(', ')}` : `${rule.from} may only depend on ${rule.allow!.join(', ')}`);
      out.push({
        kind: 'rule', severity: rule.severity ?? 'error', from, to, edges, reason: rule.reason,
        message: `${from} depends on ${to}, which breaks the rule "${label}"`,
        fix: denied ? denyFix() : allowFix(rule.allow!.join(' or ')),
        avoid: avoidDodges(config, edges, denied ? undefined : rule.allow!.join(' or ')),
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
      const causes = breakAt.map((b) => out.find((v) => v.kind !== 'cycle' && v.severity === 'error' && v.from === b.from && v.to === b.to));
      const base = { kind: 'cycle' as const, severity: config.cycles, from: cycle[0]!, to: cycle[0]!, cycle, loop, breakAt, edges };
      if (causes.every((v) => v !== undefined)) {
        out.push({ ...base, ...causedCycle(graph, config, cycle, breakAt, out, causes) });
        for (const cause of causes) {
          cause.fix += ` This import also closes the dependency cycle between ${cycle.join(', ')}: fixing it breaks that cycle too, `
            + "so keep the cycle's other imports.";
        }
        continue;
      }
      const remove = breakAt.map((b) => `${b.from} → ${b.to}`).join(' and ');
      out.push({
        ...base,
        message: `dependency cycle between ${cycle.join(', ')}; remove ${remove} to break it`,
        fix: breakAt.map((b) => `Remove ${b.from} → ${b.to}. `
          + moveOrInvert(config, b.from, b.to, b.edges, `${b.from} or a path both may depend on`, 'invert it')).join(' '),
        avoid: avoidCycleDodges(config, breakAt[0]!.from),
      });
    }
  }
  return out;
}

const joinAnd = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/**
 * A cycle that the errors in `causes` close: fixing them breaks it, so the cycle's other dependencies, those that break
 * no layer or rule, are allowed and stay. Agents told only "a cycle" cut or copy around those instead.
 */
function causedCycle(graph: ModuleGraph, config: PlumblineConfig, cycle: string[], breakAt: CycleBreak[], violations: Violation[], causes: Violation[]) {
  const refs: ViolationRef[] = causes.map((v) => ({ kind: v.kind as ViolationRef['kind'], from: v.from, to: v.to }));
  const named = joinAnd(refs.map((r) => `the ${r.kind} violation ${r.from} → ${r.to}`));
  const breaks = new Set(breakAt.map((b) => `${b.from}\0${b.to}`));
  const broken = new Set(violations.filter((v) => v.kind !== 'cycle' && v.severity === 'error').map((v) => `${v.from}\0${v.to}`));
  const allowed: CycleBreak[] = [];
  for (const from of cycle) {
    for (const [to, edges] of graph.deps.get(from) ?? []) {
      const key = `${from}\0${to}`;
      if (to !== from && cycle.includes(to) && !breaks.has(key) && !broken.has(key)) allowed.push({ from, to, edges });
    }
  }
  const shown = allowed.slice(0, 5);
  const more = allowed.length > shown.length ? ` (and ${allowed.length - shown.length} more)` : '';
  const listed = joinAnd(shown.map((d) => `${d.from} → ${d.to}${describeUse(d.edges) ? ` (${describeUse(d.edges)!.text})` : ''}`));
  const keep = allowed.length
    ? ` Keep the cycle's other imports: ${listed}${more} ${allowed.length === 1 ? 'is' : 'are'} allowed.`
    : '';
  const use = describeUse(allowed.flatMap((d) => d.edges));
  const it = use?.plural ? 'them' : 'it';
  const what = use?.names.length ? use.names.map(code).join(', ') : `what ${use?.plural ? 'they import' : 'it imports'}`;
  const those = allowed.length === 1 ? 'that import is' : 'those imports are';
  const froms = joinAnd([...new Set(allowed.map((d) => d.from))]);
  return {
    message: `dependency cycle between ${cycle.join(', ')}, caused by ${named}: fixing ${causes.length === 1 ? 'that' : 'them'} breaks it`,
    causedBy: refs,
    fix: `Fix ${named}: that breaks the cycle.${keep}`,
    avoid: [
      ...(allowed.length ? [`removing ${joinAnd(shown.map((d) => `${d.from} → ${d.to}`))}${more} to break the cycle, or copying or retyping ${what} in ${froms} instead of importing ${it}: ${those} allowed`] : []),
      ...avoidCycleDodges(config, breakAt[0]!.from),
    ],
  };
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
