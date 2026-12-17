import type { Severity } from './config.js';
import { buildModuleGraph, findCycles, orderModules, weight, type ModuleGraph } from './graph.js';
import type { Project } from './project.js';
import { checkGraph, checkPair, findPath, layerIndex, type Violation } from './rules.js';

export interface DsmCell {
  /** Index in `modules` of the module that depends. */
  from: number;
  /** Index in `modules` of the module it depends on. */
  to: number;
  weight: number;
  /** Worst violation on this dependency, if any. */
  violation?: Severity;
  /** True when both modules are in the same cycle. */
  cyclic?: boolean;
  /** [fromFile, toFile, line] for every import behind this cell. */
  edges: [string, string, number][];
}

/** The dependency structure matrix as plain JSON: modules in layer order (top layer first) and the dependencies between them. */
export interface Dsm {
  root: string;
  generatedAt: string;
  modules: { name: string; files: number; layer?: number }[];
  cells: DsmCell[];
  cycles: string[][];
  violations: Violation[];
  stats: { files: number; modules: number; dependencies: number; externalImports: number; errors: number; warnings: number };
}

export function buildDsm(project: Project, graph: ModuleGraph = buildModuleGraph(project)): Dsm {
  const order = orderModules(graph, project.config);
  const pos = new Map(order.map((m, i) => [m, i]));
  const cycles = findCycles(graph);
  const cycleOf = new Map<string, number>();
  cycles.forEach((c, i) => c.forEach((m) => cycleOf.set(m, i)));
  const violations = checkGraph(graph, project.config);
  const cells: DsmCell[] = [];
  for (const [from, row] of graph.deps) {
    for (const [to, edges] of row) {
      const v = checkPair(project.config, from, to);
      const cyclic = cycleOf.has(from) && cycleOf.get(from) === cycleOf.get(to);
      const severity = v.some((x) => x.severity === 'error') ? 'error' : v.length ? 'warn' : cyclic && project.config.cycles !== 'off' ? project.config.cycles : undefined;
      cells.push({
        from: pos.get(from)!, to: pos.get(to)!, weight: weight(edges),
        ...(severity ? { violation: severity } : {}),
        ...(cyclic ? { cyclic: true } : {}),
        edges: edges.map((e) => [e.from, e.to, e.line]),
      });
    }
  }
  let externalImports = 0;
  let deps = 0;
  for (const f of project.files.values()) {
    externalImports += f.external.length;
    deps += f.edges.length;
  }
  return {
    root: project.root,
    generatedAt: new Date().toISOString(),
    modules: order.map((name) => {
      const layer = layerIndex(project.config, name);
      return { name, files: graph.sizes.get(name) ?? 0, ...(layer === -1 ? {} : { layer: layer + 1 }) };
    }),
    cells,
    cycles,
    violations,
    stats: {
      files: project.files.size, modules: order.length, dependencies: deps, externalImports,
      errors: violations.filter((v) => v.severity === 'error').length,
      warnings: violations.filter((v) => v.severity === 'warn').length,
    },
  };
}

/** The module a target belongs to: a module name, an existing or planned file, or a folder. */
export function moduleForTarget(project: Project, target: string): string {
  const t = target.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  if (project.files.has(t)) return project.moduleOf(t);
  if (project.config.modules[t] || [...project.files.values()].some((f) => f.module === t)) return t;
  return project.moduleOf(/\.[a-z0-9]+$/i.test(t) ? t : `${t}/_`);
}

/** Resolves a user-supplied target (module name, file path or folder) to modules or files. */
export function resolveTarget(project: Project, target: string): { kind: 'module' | 'file'; name: string } | undefined {
  const t = target.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/$/, '');
  if (project.files.has(t)) return { kind: 'file', name: t };
  for (const f of project.files.values()) if (f.module === t) return { kind: 'module', name: t };
  // A folder or a file that does not exist yet: use the module it would belong to.
  const m = moduleForTarget(project, t);
  for (const f of project.files.values()) if (f.module === m) return { kind: 'module', name: m };
  return undefined;
}

export interface DependencyReport {
  target: string;
  kind: 'module' | 'file';
  /** Grouped by the other module, with the files and lines involved. */
  modules: { module: string; imports: { from: string; to: string; line: number }[] }[];
}

/** Who depends on the target (direction "in"), or what the target depends on ("out"). */
export function dependencies(project: Project, target: string, direction: 'in' | 'out'): DependencyReport | undefined {
  const t = resolveTarget(project, target);
  if (!t) return undefined;
  const matches = (file: string) => (t.kind === 'file' ? file === t.name : project.moduleOf(file) === t.name);
  const groups = new Map<string, { from: string; to: string; line: number }[]>();
  for (const e of project.edges()) {
    const hit = direction === 'in' ? matches(e.to) && !matches(e.from) : matches(e.from) && !matches(e.to);
    if (!hit) continue;
    const other = project.moduleOf(direction === 'in' ? e.from : e.to);
    let list = groups.get(other);
    if (!list) groups.set(other, (list = []));
    list.push({ from: e.from, to: e.to, line: e.line });
  }
  return {
    target: t.name,
    kind: t.kind,
    modules: [...groups].sort((a, b) => b[1].length - a[1].length).map(([module, imports]) => ({ module, imports })),
  };
}

export interface ImportCheck {
  allowed: boolean;
  fromModule: string;
  toModule: string;
  violations: Violation[];
  /** If the new dependency would close a cycle: the existing path back from the target to the source. */
  wouldCreateCycle?: string[];
}

/**
 * Answers "may code in `from` import `to`?" before the import is written.
 * Both may be files (existing or planned), folders or module names.
 */
export function checkImport(project: Project, from: string, to: string, graph: ModuleGraph = buildModuleGraph(project)): ImportCheck {
  const fm = moduleForTarget(project, from);
  const tm = moduleForTarget(project, to);
  const violations = checkPair(project.config, fm, tm);
  const back = fm === tm ? undefined : findPath(graph, tm, fm);
  const cycleBlocks = back !== undefined && project.config.cycles === 'error';
  return {
    allowed: !violations.some((v) => v.severity === 'error') && !cycleBlocks,
    fromModule: fm,
    toModule: tm,
    violations,
    ...(back ? { wouldCreateCycle: [fm, ...back] } : {}),
  };
}
