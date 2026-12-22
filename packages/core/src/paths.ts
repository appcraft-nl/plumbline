import { extname, resolve } from 'node:path';
import { buildModuleGraph, forwardedDestinations, type ModuleGraph } from './graph.js';
import { containsPath, FALLBACK_DEPTH, moduleOf } from './modules.js';
import { relativeInside } from './posix.js';
import type { Edge, Project } from './project.js';
import { checkPair, findPath, type Violation } from './rules.js';

export function normalizeTarget(project: Project, target: string): string {
  const path = relativeInside(project.root, resolve(project.root, target.replace(/\\/g, '/')));
  if (path === undefined) throw new Error(`Path is outside the project: ${target}`);
  return path || '.';
}

export interface DependencyReport {
  target: string;
  kind: 'folder' | 'file';
  paths: { path: string; imports: { from: string; to: string; line: number }[] }[];
}

/** Reports imports crossing the boundary of the requested file or folder. */
export function dependencies(project: Project, target: string, direction: 'in' | 'out'): DependencyReport | undefined {
  const path = normalizeTarget(project, target);
  const isFile = project.files.has(path);
  const matches = (file: string) => isFile ? file === path : containsPath(path, file);
  if (!isFile && path !== '.' && ![...project.files.keys()].some(matches)) return undefined;

  const groups = new Map<string, { from: string; to: string; line: number }[]>();
  for (const { from, to, line } of project.edges()) {
    const [inside, outside] = direction === 'out' ? [from, to] : [to, from];
    if (!matches(inside) || matches(outside)) continue;
    let imports = groups.get(outside);
    if (!imports) groups.set(outside, imports = []);
    imports.push({ from, to, line });
  }
  return {
    target: path,
    kind: isFile ? 'file' : 'folder',
    paths: [...groups]
      .sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))
      .map(([path, imports]) => ({ path, imports })),
  };
}

export interface ImportCheck {
  allowed: boolean;
  from: string;
  to: string;
  fromPaths: string[];
  toPaths: string[];
  violations: Violation[];
  /** A closed path through the architecture graph if the import would create a cycle. */
  wouldCreateCycle?: string[];
  /**
   * Without `names`: the names the target file re-exports from files the source may not import. Importing one of them
   * counts as importing its file. With `names`, those are checked and reported as violations instead.
   */
  reexports?: { name: string; file: string }[];
}

function architecturePaths(project: Project, path: string): string[] {
  if (project.files.has(path)) return [project.moduleOf(path)];
  const modules = new Set<string>();
  for (const file of project.files.values()) if (containsPath(path, file.path)) modules.add(file.module);
  if (modules.size) return [...modules].sort();
  const kind = project.extensions.includes(extname(path)) ? 'file' : 'folder';
  return [moduleOf(path, project.config, FALLBACK_DEPTH, kind)];
}

/**
 * Checks a proposed dependency between existing or planned paths. A folder covers all its scanned files. `names` are
 * what the import would name; when the target file re-exports one of them, the file that defines it is checked too.
 */
export function checkImport(project: Project, source: string, target: string, graph: ModuleGraph = buildModuleGraph(project), names?: string[]): ImportCheck {
  const from = normalizeTarget(project, source);
  const to = normalizeTarget(project, target);
  const fromPaths = architecturePaths(project, from);
  const toPaths = architecturePaths(project, to);
  const violations: Violation[] = [];
  let wouldCreateCycle: string[] | undefined;
  for (const a of fromPaths) {
    for (const b of toPaths) {
      violations.push(...checkPair(project.config, a, b));
      if (!wouldCreateCycle && a !== b) {
        const back = findPath(graph, b, a);
        if (back) wouldCreateCycle = [a, ...back];
      }
    }
  }
  const { destinations, advisory } = forwardedDestinations(project, to, names);
  const reexports: { name: string; file: string }[] = [];
  if (!advisory) {
    const modules = new Map<string, Edge[]>();
    for (const destination of destinations) {
      const edges = modules.get(destination.module) ?? [];
      edges.push({ from, to: destination.file, line: 1, specifier: to, via: destination.via, names: destination.names.map(n => n.origin) });
      modules.set(destination.module, edges);
    }
    for (const a of fromPaths) {
      for (const [b, edges] of modules) {
        violations.push(...checkPair(project.config, a, b, edges, { through: [to] }).map(v => ({ ...v, edges: [] })));
      }
    }
  } else {
    for (const { file, module, names: forwardedNames } of destinations) {
      if (fromPaths.some((a) => checkPair(project.config, a, module).some((v) => v.severity === 'error'))) {
        for (const { imported } of forwardedNames) reexports.push({ name: imported, file });
      }
    }
  }
  return {
    allowed: !violations.some((v) => v.severity === 'error') && !(wouldCreateCycle && project.config.cycles === 'error'),
    from, to, fromPaths, toPaths, violations,
    ...(wouldCreateCycle ? { wouldCreateCycle } : {}),
    ...(reexports.length ? { reexports } : {}),
  };
}

/** What an allowed import's target passes on that the source may not import, as a sentence; undefined if nothing. */
export function describePassedOn(check: ImportCheck): string | undefined {
  if (!check.reexports?.length) return undefined;
  const byFile = new Map<string, string[]>();
  for (const { name, file } of check.reexports) byFile.set(file, [...(byFile.get(file) ?? []), `\`${name}\``]);
  const what = [...byFile].map(([file, names]) => `${names.join(', ')} from ${file}`).join(' and ');
  const one = check.reexports.length === 1;
  return `${check.to} passes on ${what}, which ${check.fromPaths.join(' and ')} may not import: `
    + `importing ${one ? 'that name' : 'those names'} from it counts as importing ${one ? 'it' : 'them'} from there.`;
}
