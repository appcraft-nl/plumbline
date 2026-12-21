// Copies that dodge a rule: a path may not import a file, so the name it wants is defined again in a path it may
// import. There is no re-export to follow, only the same name exported by two files: a warning, since it may be a
// coincidence.
import { markOrigin, type Changes, type Origin } from './changes.js';
import { nameOrigin } from './graph.js';
import type { Edge, Project } from './project.js';
import { checkPair } from './rules.js';

export interface Lookalike {
  /** The file that exports the name like `original` does: perhaps a copy of it, or a wrapper that only calls it. */
  file: string;
  name: string;
  /** A file that exports the same name, or the one `forwards` calls, in a path the importers may not import. */
  original: string;
  /** When `name` only passes its call on: the name it calls in `original` (whatever `name` is). */
  forwards?: string;
  /** The imports of the name from `file` by paths that may not import `original`. */
  edges: Edge[];
  severity: 'warn';
  message: string;
  fix: string;
  /** As for violations (see `markOrigin`). */
  origin?: Origin;
  introducedEdges?: Edge[];
}

/**
 * Names imported from a file that a file the importers may not import exports too, or that only pass their call on
 * to such a file (a wrapper under any name).
 */
export function findLookalikes(project: Project, changes?: Changes): Lookalike[] {
  const config = project.config;
  const exporters = new Map<string, string[]>();
  for (const f of project.files.values()) {
    for (const name of f.exports) {
      if (name === 'default') continue;
      let paths = exporters.get(name);
      if (!paths) exporters.set(name, paths = []);
      paths.push(f.path);
    }
  }
  const blocks = new Map<string, boolean>();
  const forbidden = (from: string, to: string) => {
    const key = `${from}\0${to}`;
    let hit = blocks.get(key);
    if (hit === undefined) blocks.set(key, (hit = checkPair(config, from, to).some((v) => v.severity === 'error')));
    return hit;
  };
  const found = new Map<string, Lookalike>();
  for (const f of project.files.values()) {
    for (const edge of f.edges) {
      const target = project.files.get(edge.to);
      const copyPath = project.moduleOf(edge.to);
      // A copy in the importer's own path is the fix that moves the code there, not a dodge.
      if (!target || copyPath === f.module || forbidden(f.module, copyPath)) continue;
      for (const name of edge.names ?? []) {
        if (!target.exports.includes(name)) continue;
        // A function that only calls what the importer may not import, under whatever name.
        for (const inner of target.edges) {
          for (const [as, called] of inner.forwardedAs ?? []) {
            if (as !== name) continue;
            const origin = nameOrigin(project, inner.to, called) ?? { file: inner.to, name: called };
            const originalPath = project.moduleOf(origin.file);
            if (originalPath === copyPath || originalPath === f.module || !forbidden(f.module, originalPath)) continue;
            const key = `${f.module}\0${edge.to}\0${name}\0${origin.file}`;
            const known = found.get(key);
            if (known) {
              if (!known.edges.includes(edge)) known.edges.push(edge);
              continue;
            }
            found.set(key, {
              file: edge.to, name, original: origin.file, forwards: origin.name, edges: [edge], severity: 'warn',
              message: `${edge.to} exports \`${name}\`, which only passes the call on to \`${origin.name}\` from ${origin.file}, `
                + `which ${f.module} may not import`,
              fix: `Give \`${name}\` code of its own that does what ${f.module} needs, or move \`${origin.name}\` to ${f.module} `
                + `if only ${f.module} needs it.`,
            });
          }
        }
        for (const original of exporters.get(name) ?? []) {
          const originalPath = project.moduleOf(original);
          if (original === edge.to || originalPath === copyPath || originalPath === f.module || !forbidden(f.module, originalPath)) continue;
          const key = `${f.module}\0${edge.to}\0${name}\0${original}`;
          const known = found.get(key);
          if (known) {
            if (!known.edges.includes(edge)) known.edges.push(edge);
            continue;
          }
          found.set(key, {
            file: edge.to, name, original, edges: [edge], severity: 'warn',
            message: `${edge.to} exports \`${name}\` like ${original}, which ${f.module} may not import`,
            fix: forbidden(copyPath, originalPath)
              ? 'If it is a copy, keep one, in a path every file that uses it may import.'
              : `If it is a copy, or only passes the call on, call the original from code in ${copyPath} that does what ${f.module} needs, `
                + `or move it to ${f.module} if only ${f.module} needs it.`,
          });
        }
      }
    }
  }
  return [...found.values()].map((item) => markOrigin(item, changes, [item.file]));
}
