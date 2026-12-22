import type { PlumblineConfig, Severity } from './config.js';
import { chooseFix, combine, layerAbove, TECHNIQUES, type Confidence, type FixChoice, type NameFix, type Technique } from './fix-choice.js';
import { cycleBreaks, findCycles, type ModuleGraph } from './graph.js';
import { containsPath, covers, layerGroup, layerIndex, layerPosition, responsibilityOf } from './modules.js';
import type { Origin } from './changes.js';
import type { Edge } from './project.js';
import { denies, forbids, forbiddenRules, violatesLayer } from './pair-policy.js';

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
  /**
   * The technique `fix` uses, when Plumbline chose it from the code (see `chooseFix`): for layer violations and cycles
   * with imports to go by. `design-decision` means there is no fix to apply: ask the user.
   */
  technique?: Technique;
  /** How sure the choice of `technique` is: high, low, or none for a design decision. */
  confidence?: Confidence;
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
        if (!violatesLayer(config, from.layer, to.layer)) return [];
        redundant = true;
      }
    }
    return redundant ? [`Rule ${index + 1} (${rule.name ?? rule.from}) is already covered by the layers for scanned paths.`] : [];
  });
}

export interface PairOptions {
  /**
   * The pass-through files the dependency only goes through (by default those of its edges when every edge has `via`):
   * then the fix is to stop re-exporting, not to reach `to` some other way.
   */
  through?: string[];
  /** The graph the edges come from: with it, the fix for a layer violation is chosen from the code (see `chooseFix`). */
  graph?: ModuleGraph;
}

/** Checks one module-level dependency against layers and rules. Edges are attached as evidence. */
export function checkPair(config: PlumblineConfig, from: string, to: string, edges: Edge[] = [], options: PairOptions = {}): Violation[] {
  if (from === to) return [];
  const { through = passThroughFiles(edges), graph } = options;
  const out = checkLayersAndRules(config, from, to, edges, graph);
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
 * The fix that `choice` chose, or without one (no imports to go by): moving what `from` uses from `to` into `from`
 * when it is pure, and the inversion otherwise: `from` declares what it needs, `to` implements it, and the layer above
 * both passes the implementation in.
 */
function moveOrInvert(config: PlumblineConfig, from: string, to: string, edges: Edge[], into: string, invert: string, choice?: FixChoice): string {
  if (choice) return describeChoice(config, from, to, choice);
  const use = describeUse(edges);
  const [it, its, is] = use?.plural ? ['them', 'their', 'are'] : ['it', 'its', 'is'];
  const top = layerAbove(config, from, to);
  const above = top ? `a layer above both (${top})` : 'code that uses both';
  return `If ${use?.text ?? `what ${from} uses from ${to}`} ${is} pure (no I/O, and no imports of ${its} own from ${to} or from packages), `
    + `move ${it} into ${into}. Otherwise ${invert}: declare what ${from} needs in ${from} (an interface or a function type), `
    + `implement it in ${to}, and pass the implementation in from ${above}.`;
}

/** The names of some verdicts as fix texts give them (`` `a`, `b` from x.ts and y.ts ``), and whether they are several. */
function describeNames(fixes: NameFix[]): { text: string; plural: boolean } {
  const byFile = new Map<string, string[]>();
  for (const { signals: { file, name } } of fixes) byFile.set(file, [...(byFile.get(file) ?? []), ...(name === '*' ? [] : [name])]);
  const text = joinAnd([...byFile].map(([file, names]) => (names.length ? `${names.map(code).join(', ')} from ${file}` : file)));
  return { text, plural: fixes.length > 1 };
}

/** Up to three paths, then how many more. */
const listPaths = (paths: string[]) => joinAnd(paths.length > 3 ? [...paths.slice(0, 3), `${paths.length - 3} more`] : paths);

/** How a name's file reaches I/O: `a.ts imports b.ts, which imports node:fs`. */
function ioEvidence({ signals: { io } }: NameFix): string {
  const [first, ...rest] = io!.through;
  const end = io!.byPath ? `is in ${io!.what}` : io!.global ? `uses the global ${code(io!.what)}` : `imports ${io!.what}`;
  return [first, ...rest.map((f) => `imports ${f}, which`)].join(' ') + ` ${end}`;
}

/** The sentences that carry out a chosen fix of `from` → `to`: one group of names per technique, in the decision order. */
function describeChoice(config: PlumblineConfig, from: string, to: string, choice: FixChoice): string {
  const ask = `Ask the user how ${from} and ${to} should depend on each other before changing code; do not merge them.`;
  if (choice.heavy) {
    return `How they depend on each other is a design decision: they import each other heavily (${choice.heavy[0]} imports one way, `
      + `${choice.heavy[1]} the other). ${ask}`;
  }
  const lowerToo = hasLowerLayer(config, from);
  const into = (target?: string) => (!target ? 'a path both may depend on' : target === from && lowerToo ? `${from} or a lower layer` : target);
  const above = layerAbove(config, from, to);
  const onlyTypes = choice.names.every((n) => n.technique === 'move-types' && n.signals.declaredAs !== 'value');
  const sentences: string[] = [];
  for (const technique of TECHNIQUES) {
    const group = choice.names.filter((n) => n.technique === technique);
    if (!group.length) continue;
    const names = describeNames(group);
    const [it, its, s] = names.plural ? ['them', 'their', ''] : ['it', 'its', 's'];
    const [does, theFile, fileImports] = names.plural ? ['do', 'files', 'files import'] : ['does', 'file', 'file imports'];
    const low = group.some((n) => n.confidence === 'low');
    const target = group[0]!.target;
    const importsOnly = group.some((n) => n.signals.importsOnly);
    const pure = importsOnly ? `${names.plural ? 'they import' : 'it imports'} nothing that does I/O` : `${names.plural ? 'they do' : 'it does'} no I/O`;
    const checkIo = `Check first, since Plumbline sees only the imports of this language: if ${names.plural ? 'they do' : 'it does'} I/O without an import `
      + '(a built-in), invert the dependency instead';
    if (technique === 'move-types') {
      const types = group.filter((n) => n.signals.declaredAs !== 'value');
      const classes = group.filter((n) => n.signals.declaredAs === 'value');
      if (types.length) sentences.push(onlyTypes ? `Only types cross: move ${describeNames(types).text} into ${into(target)}.` : `Move the type${types.length > 1 ? 's' : ''} ${describeNames(types).text} into ${into(target)}.`);
      if (classes.length) {
        const one = classes.length === 1;
        sentences.push(`${describeNames(classes).text} ${one ? 'is' : 'are'} only used as a type: declare the type ${from} needs in ${from} `
          + `(${one ? 'an interface the class satisfies' : 'interfaces the classes satisfy'}) and import that instead.`);
      }
      const needs = [...new Set(group.flatMap((n) => n.needs ?? []))];
      if (needs.length) sentences.push(`Check first what ${names.plural ? 'they refer' : 'it refers'} to in ${listPaths(needs)}: that has to move too.`);
    } else if (technique === 'move') {
      sentences.push(`Move ${names.text} into ${target}: only ${from} ${importsOnly ? 'imports' : 'uses'} ${it}, ${pure}, `
        + `and ${its} ${fileImports} nothing else from ${to}.`);
      if (importsOnly) {
        const shared = group.find((n) => n.signals.importsOnly)!.ifShared;
        sentences.push(`${checkIo}; if other code in ${to} uses ${it}, `
          + (shared === from ? `that code can import ${it} from ${from}.` : `move ${it} into ${shared ?? 'a path both may depend on'} instead.`));
      }
    } else if (technique === 'demote') {
      const others = [...new Set(group.flatMap((n) => [...(n.signals.usedInFile ? [n.signals.file] : []), ...n.signals.users]))]
        .filter((u) => !containsPath(from, u));
      sentences.push(`Move ${names.text} down into ${into(target)}: ${pure} and ${its} ${fileImports} `
        + `nothing else from ${to}, and ${listPaths(others)} use${others.length === 1 ? 's' : ''} ${it} too, which may still import ${it} there.`);
      if (importsOnly) sentences.push(`${checkIo}.`);
    } else if (technique === 'invert') {
      sentences.push(`Invert the dependency on ${names.text}, which ${does} I/O (${joinAnd([...new Set(group.map(ioEvidence))])}): `
        + `declare what ${from} needs in ${from} (an interface or a function type), implement it in ${to}, and pass the implementation in `
        + `from ${above ? `a layer above both (${above})` : 'code that uses both'}.`);
      if (low) sentences.push(`Check first that ${names.plural ? 'they do' : 'it does'} I/O: only ${its} folder says so.`);
    } else if (technique === 'escalate') {
      const users = [...new Set(group.flatMap((n) => n.files ?? []))];
      sentences.push(`Escalate the code in ${from} that uses ${names.text}: ${its} ${fileImports} from both ${from} and ${to}, so ${it} `
        + `cannot move into ${from}. Move ${users.length ? listPaths(users) : 'that code'} into `
        + `${target ? `a layer above both (${target})` : 'a new path above both'}, which may import both.`);
      if (low) sentences.push(`Check first that nothing else in ${from} needs that code.`);
    } else if (technique === 'split') {
      const moved = [...new Set(group.flatMap((n) => n.files ?? []))];
      const needed = moved.filter((f) => !group.some((n) => n.signals.file === f));
      sentences.push(`Split ${to}: ${names.text} need${s} only ${joinAnd(needed)}, and those files import nothing else from ${to}. `
        + `Move ${joinAnd(moved)} out of ${to} into ${into(target)}. Check first that ${to} has no other reason to keep them.`);
    } else {
      const needs = [...new Set(group.flatMap((n) => n.needs ?? []))];
      sentences.push(`Where ${names.text} belong${s} is a design decision: ${its} ${theFile} need${names.plural ? '' : 's'} ${listPaths(needs)}, `
        + `which ${needs.length === 1 ? 'is' : 'are'} most of ${to}. ${ask}`);
    }
  }
  return sentences.join(' ');
}

/** Whether the layers that `path` is checked with go on below its own. */
function hasLowerLayer(config: PlumblineConfig, path: string): boolean {
  const index = layerIndex(config, path);
  return index < layerGroup(config, index).end - 1;
}

/** The layer at `index` as messages name it: `layer 2`, or `layer 2 of Application` in a group. */
function layerLabel(config: PlumblineConfig, index: number): string {
  const { group, layer } = layerPosition(config, index);
  return `layer ${layer}${group === undefined ? '' : ` of ${group}`}`;
}

/**
 * A path as a message first names it: followed by its layer when given (by index), and by its responsibility from the
 * architecture file when it has one, so whoever reads the message knows what belongs there.
 */
function mention(config: PlumblineConfig, path: string, layer?: number): string {
  const responsibility = responsibilityOf(config, path);
  const notes = [layer === undefined ? undefined : layerLabel(config, layer), responsibility].filter(Boolean).join(': ');
  return notes ? `${path} (${notes})` : path;
}

/** What a path is responsible for, quoted: as the architecture file states it, without the closing period, or else the path itself. */
function responsibility(config: PlumblineConfig, path: string): string {
  return `"${responsibilityOf(config, path)?.replace(/\.$/, '') ?? path}"`;
}

function checkLayersAndRules(config: PlumblineConfig, from: string, to: string, edges: Edge[], graph?: ModuleGraph): Violation[] {
  const out: Violation[] = [];
  const use = describeUse(edges);
  const it = use?.plural ? 'them' : 'it';
  const lf = layerIndex(config, from);
  const lt = layerIndex(config, to);
  if (violatesLayer(config, lf, lt)) {
    const lower = hasLowerLayer(config, from);
    const choice = graph && chooseFix(graph, config, { from, to, edges });
    const chosen = choice ? { technique: choice.technique, confidence: choice.confidence } : {};
    if (lt < lf) {
      out.push({
        kind: 'layer', severity: 'error', from, to, edges,
        message: `${mention(config, from, lf)} depends on ${mention(config, to, lt)}, but layers may only depend on layers below them`,
        fix: `Keep ${from} independent of ${to}. `
          + moveOrInvert(config, from, to, edges, `${from}${lower ? ' or a lower layer' : ''}`, 'invert the dependency', choice),
        ...chosen,
        avoid: [avoidMovingIo(from), ...avoidDodges(config, edges)],
      });
    } else {
      out.push({
        kind: 'layer', severity: 'error', from, to, edges,
        message: `${mention(config, from)} and ${mention(config, to)} are siblings in ${layerLabel(config, lf)} and must not depend on each other`,
        fix: choice
          ? `Keep ${from} and ${to} independent. ${describeChoice(config, from, to, choice)}`
          : `Keep ${from} and ${to} independent: move ${use?.text ?? `what ${from} uses from ${to}`} into ${lower ? 'a lower layer' : 'a new layer below them'}, `
            + 'or let a higher layer combine the two.',
        ...chosen,
        avoid: [avoidMovingIo(lower ? 'a lower layer' : 'a new layer below them'), ...avoidDodges(config, edges)],
      });
    }
  }
  const denyFix = () => use
    ? `${from} uses ${use.text}: reach ${it} through a path the rule permits, or move ${it} out of ${to} to a path ${from} may use.`
    : `Reach what ${from} needs from ${to} through a path the rule permits, or move that code out of ${to} to a path ${from} may use.`;
  const allowFix = (allow: string[]) => {
    const allowed = allow.join(' or ');
    const fit = `Ensure a good layer-boundary fit by refactoring the logic that is now inside ${responsibility(config, from)} `
      + `towards ${allow.map((p) => responsibility(config, p)).join(' or ')}.`;
    return use
      ? `${from} uses ${use.text}: call ${it} from code in ${allowed} that does what ${from} needs, or move ${it} to ${from} if only ${from} needs ${it}. ${fit}`
      : `Have code in ${allowed} do what ${from} needs from ${to}, instead of importing ${to} from ${from} directly. ${fit}`;
  };
  for (const rule of forbiddenRules(config, from, to)) {
    const denied = denies(rule, to);
    const label = rule.name ?? (denied ? `${rule.from} must not depend on ${rule.deny!.join(', ')}` : `${rule.from} may only depend on ${rule.allow!.join(', ')}`);
    out.push({
      kind: 'rule', severity: rule.severity ?? 'error', from, to, edges, reason: rule.reason,
      message: `${mention(config, from)} depends on ${mention(config, to)}, which breaks the rule "${label}"`,
      fix: denied ? denyFix() : allowFix(rule.allow!),
      avoid: avoidDodges(config, edges, denied ? undefined : rule.allow!.join(' or ')),
    });
  }
  return out;
}

/** Where to break a cycle of architecture paths, and a loop through the first break that shows why it is one. */
export function explainCycle(graph: ModuleGraph, config: PlumblineConfig, cycle: string[]): { loop: string[]; breakAt: CycleBreak[] } {
  const against = (from: string, to: string) => violatesLayer(config, layerIndex(config, from), layerIndex(config, to));
  const breakAt = cycleBreaks(graph, cycle, against).map(([from, to]) => ({ from, to, edges: graph.deps.get(from)!.get(to)! }));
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
  for (const [from, row] of pairs) for (const [to, edges] of row) out.push(...checkPair(config, from, to, edges, { graph }));
  if (config.cycles !== 'off') {
    for (const cycle of findCycles(graph)) {
      const edges: Edge[] = [];
      for (const a of cycle) for (const b of cycle) edges.push(...(graph.deps.get(a)?.get(b) ?? []));
      const { loop, breakAt } = explainCycle(graph, config, cycle);
      const causes = breakAt.map((b) => out.find((v) => v.kind !== 'cycle' && v.severity === 'error' && v.from === b.from && v.to === b.to));
      const base = { kind: 'cycle' as const, severity: config.cycles, from: cycle[0]!, to: cycle[0]!, cycle, loop, breakAt, edges };
      if (causes.every((v) => v !== undefined)) {
        const allowed = allowedInCycle(graph, cycle, out);
        out.push({ ...base, ...causedCycle(config, cycle, breakAt, causes, allowed) });
        // The other imports between the cycle's paths are allowed, or violations with fixes of their own.
        const keep = allowed.length ? ", so keep the cycle's other imports" : '';
        for (const cause of causes) {
          cause.fix += ` This import also closes the dependency cycle between ${cycle.join(', ')}: fixing it breaks that cycle too${keep}.`;
        }
        continue;
      }
      const remove = breakAt.map((b) => `${b.from} → ${b.to}`).join(' and ');
      const choices = breakAt.map((b) => chooseFix(graph, config, b));
      const chosen = choices.every((c) => c !== undefined) ? combine(choices) : {};
      out.push({
        ...base,
        message: `dependency cycle between ${cycle.map((p) => mention(config, p)).join(', ')}; remove ${remove} to break it`,
        fix: breakAt.map((b, i) => `Remove ${b.from} → ${b.to}. `
          + moveOrInvert(config, b.from, b.to, b.edges, `${b.from} or a path both may depend on`, 'invert it', choices[i])).join(' '),
        ...chosen,
        avoid: avoidCycleDodges(config, breakAt[0]!.from),
      });
    }
  }
  return out;
}

const joinAnd = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** The dependencies between a cycle's paths without layer or rule errors, when errors alone close the cycle. */
function allowedInCycle(graph: ModuleGraph, cycle: string[], violations: Violation[]): CycleBreak[] {
  const broken = new Set(violations.filter((v) => v.kind !== 'cycle' && v.severity === 'error').map((v) => `${v.from}\0${v.to}`));
  const allowed: CycleBreak[] = [];
  for (const from of cycle) {
    for (const [to, edges] of graph.deps.get(from) ?? []) {
      const key = `${from}\0${to}`;
      if (to !== from && cycle.includes(to) && !broken.has(key)) allowed.push({ from, to, edges });
    }
  }
  return allowed;
}

/**
 * A cycle that the errors in `causes` close: fixing them breaks it, so the cycle's other dependencies, those that break
 * no layer or rule, are allowed and stay. Agents told only "a cycle" cut or copy around those instead.
 */
function causedCycle(config: PlumblineConfig, cycle: string[], breakAt: CycleBreak[], causes: Violation[], allowed: CycleBreak[]) {
  const refs: ViolationRef[] = causes.map((v) => ({ kind: v.kind as ViolationRef['kind'], from: v.from, to: v.to }));
  const named = joinAnd(refs.map((r) => `the ${r.kind} violation ${r.from} → ${r.to}`));
  const shown = allowed.slice(0, 5);
  const more = allowed.length > shown.length ? ` (and ${allowed.length - shown.length} more)` : '';
  const listed = joinAnd(shown.map((d) => {
    const use = describeUse(d.edges);
    return `${d.from} → ${d.to}${use ? ` (${use.text})` : ''}`;
  }));
  const keep = allowed.length
    ? ` Keep the cycle's other imports: ${listed}${more} ${allowed.length === 1 ? 'is' : 'are'} allowed.`
    : '';
  const use = describeUse(allowed.flatMap((d) => d.edges));
  const it = use?.plural ? 'them' : 'it';
  const what = use?.names.length ? use.names.map(code).join(', ') : `what ${use?.plural ? 'they import' : 'it imports'}`;
  const those = allowed.length === 1 ? 'that import is' : 'those imports are';
  const froms = joinAnd([...new Set(allowed.map((d) => d.from))]);
  return {
    message: `dependency cycle between ${cycle.map((p) => mention(config, p)).join(', ')}, caused by ${named}: fixing ${causes.length === 1 ? 'that' : 'them'} breaks it`,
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
