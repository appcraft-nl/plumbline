import { extname, relative, resolve, sep } from 'node:path';
import { buildModuleGraph, type ModuleGraph } from './graph.js';
import type { Project } from './project.js';
import { checkPair, findPath, type Violation } from './rules.js';

export function normalizeTarget(project: Project, target: string): string {
  const path = relative(project.root, resolve(project.root, target.replace(/\\/g, '/'))).split(sep).join('/');
  if (path === '..' || path.startsWith('../')) throw new Error(`Path is outside the project: ${target}`);
  return path || '.';
}

/** True for a project-relative path or a descendant of it. */
export function containsPath(parent: string, path: string): boolean {
  return parent === '.' || path === parent || path.startsWith(parent + '/');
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
}

function architecturePaths(project: Project, path: string): string[] {
  if (project.files.has(path)) return [project.moduleOf(path)];
  const modules = new Set<string>();
  for (const file of project.files.values()) if (containsPath(path, file.path)) modules.add(file.module);
  if (modules.size) return [...modules].sort();
  const file = project.extensions.includes(extname(path)) ? path : path + '/_';
  return [project.moduleOf(file)];
}

/** Checks a proposed dependency between existing or planned paths. A folder covers all its scanned files. */
export function checkImport(project: Project, source: string, target: string, graph: ModuleGraph = buildModuleGraph(project)): ImportCheck {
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
  return {
    allowed: !violations.some((v) => v.severity === 'error') && !(wouldCreateCycle && project.config.cycles === 'error'),
    from, to, fromPaths, toPaths, violations,
    ...(wouldCreateCycle ? { wouldCreateCycle } : {}),
  };
}
