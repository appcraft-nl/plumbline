// What Plumbline knows about each name that crosses a dependency, so that a fix can be chosen from the code instead of
// left to the agent: whether it is a type or a value, which files use it, what its own file imports, and whether that
// file reaches I/O. Read from the files a module graph was built from; see `chooseFix` for how they are weighed.
import type { PlumblineConfig } from './config.js';
import { hasGlob, matchGlob } from './glob.js';
import { nameOrigin, type ModuleGraph } from './graph.js';
import type { ImportRef } from './language.js';
import type { Edge, FileFacts } from './project.js';

/** How many imports away from a name's file I/O still counts as the name's: its file, what it imports, and what that imports. */
export const IO_HOPS = 2;

/**
 * Imports that do I/O, by package or module name: Node built-ins, common database, HTTP, mail and cloud clients, and the
 * I/O modules of the other languages Plumbline reads. A name matches itself and what is below it (`fs` covers `fs/promises`,
 * `java.io` covers `java.io.File`). The architecture file's `io` adds to these.
 */
export const DEFAULT_IO_PACKAGES = [
  // Node
  'fs', 'net', 'http', 'https', 'http2', 'dgram', 'dns', 'tls', 'child_process', 'cluster', 'worker_threads', 'readline', 'sqlite',
  // JavaScript packages
  'axios', 'node-fetch', 'undici', 'got', 'ky', 'pg', 'mysql', 'mysql2', 'mongodb', 'mongoose', 'redis', 'ioredis', 'better-sqlite3',
  'sqlite3', '@prisma/client', 'drizzle-orm', 'knex', 'typeorm', 'sequelize', 'kysely', 'ws', 'socket.io', 'nodemailer', 'resend',
  'stripe', 'firebase-admin', '@aws-sdk/*', '@google-cloud/*', '@azure/*',
  // Python
  'os', 'socket', 'subprocess', 'sqlite3', 'requests', 'httpx', 'urllib', 'aiohttp', 'psycopg2', 'sqlalchemy', 'smtplib', 'boto3',
  // Go, Java, C#, Rust
  'net/http', 'database/sql', 'io/ioutil', 'java.io', 'java.net', 'java.nio', 'java.sql', 'System.IO', 'System.Net', 'System.Data',
  'std::fs', 'std::net', 'std::process', 'tokio::fs', 'tokio::net', 'reqwest', 'sqlx', 'diesel',
];

/** Folder names that hold adapters to the outside world: code in them is taken to do I/O when no import says so. */
const IO_FOLDERS = new Set(['infra', 'infrastructure', 'adapter', 'adapters']);

/** How a name's file reaches I/O. */
export interface IoReach {
  /** The import that does I/O as written (`node:fs`), with `global` the global (`fetch`), or with `byPath` the I/O folder (`src/infra`). */
  what: string;
  /** The files from the name's own file to the one that does the I/O. */
  through: string[];
  /** A global the last file uses, not an import. */
  global?: true;
  /** Only the folder says so, not an import: weaker evidence. */
  byPath?: true;
}

export interface NameSignals {
  /** The name as the file that defines it exports it; `*` when the imports do not say what they use of the file. */
  name: string;
  /** The file that defines it (re-exports followed). */
  file: string;
  /** A type when its file declares it as one, or when every import across the dependency is type-only. */
  kind: 'type' | 'value';
  /** What its file declares it as, when its language plugin says. */
  declaredAs?: 'type' | 'value';
  /** Every import of it across the dependency is type-only (`import type`). */
  typeOnly: boolean;
  /** Files other than its own that import it, directly or through re-exports and namespace imports, sorted. */
  users: string[];
  /** Its own file uses it too, besides declaring and exporting it. */
  usedInFile: boolean;
  /** Project files its own file imports (one level), in order. */
  imports: string[];
  /** How its file reaches I/O within `IO_HOPS` imports; undefined when it does not. */
  io?: IoReach;
  /**
   * Only imports are known of its file's language: other uses in the file or its package, and I/O through built-ins
   * (Python's `open`), are not seen, so `usedInFile: false` and no `io` prove nothing.
   */
  importsOnly?: true;
}

type Files = ReadonlyMap<string, FileFacts>;

/**
 * The signals for each name that the given imports bring across a dependency, in the order the imports name them.
 * Empty when the graph does not carry its files (a graph built by hand).
 */
export function nameSignals(graph: ModuleGraph, config: PlumblineConfig, edges: Edge[]): NameSignals[] {
  const files = graph.files;
  if (!files) return [];
  const units = new Map<string, { name: string; file: string; typeOnly: boolean }>();
  const add = (file: string, name: string, type: boolean) => {
    const key = `${file}\0${name}`;
    const known = units.get(key);
    if (known) known.typeOnly &&= type;
    else units.set(key, { name, file, typeOnly: type });
  };
  for (const e of edges) {
    const names = namesOf(e);
    if (!names.length || e.names?.includes('*')) add(e.to, '*', false);
    for (const name of names) {
      const origin = e.via ? undefined : nameOrigin({ files }, e.to, name);
      add(origin?.file ?? e.to, origin?.name ?? name, e.types?.includes(name) ?? false);
    }
  }
  const used = usersIndex(graph);
  return [...units.values()].map(({ name, file, typeOnly }) => {
    const facts = files.get(file);
    const declaredAs = name === '*' || !facts?.exports.includes(name) ? undefined : facts.types.includes(name) ? 'type' : 'value';
    const byName = used.get(file);
    const users = new Set(name === '*' ? [...(byName?.values() ?? [])].flatMap((s) => [...s]) : [...(byName?.get(name) ?? []), ...(byName?.get('*') ?? [])]);
    users.delete(file);
    return {
      name, file, kind: declaredAs === 'type' || typeOnly ? 'type' : 'value', ...(declaredAs ? { declaredAs } : {}), typeOnly,
      users: [...users].sort(), usedInFile: name !== '*' && !!facts?.localUses.includes(name),
      imports: [...new Set((facts?.edges ?? []).map((d) => d.to))].filter((to) => to !== file),
      ...withIo(reachesIo(files, config, file)), ...(facts?.importsOnly ? { importsOnly: true as const } : {}),
    } satisfies NameSignals;
  });
}

const withIo = (io: IoReach | undefined) => (io ? { io } : {});
const namesOf = (e: Pick<Edge, 'names'>) => (e.names ?? []).filter((n) => n && n !== '*');

/** Who imports what, by defining file and name (`*` for imports that do not name what they use), once per graph. */
const usersByGraph = new WeakMap<ModuleGraph, Map<string, Map<string, Set<string>>>>();
function usersIndex(graph: ModuleGraph): Map<string, Map<string, Set<string>>> {
  let index = usersByGraph.get(graph);
  if (index) return index;
  index = new Map();
  const files = graph.files!;
  const add = (file: string, name: string, user: string) => {
    const byName = index!.get(file) ?? new Map<string, Set<string>>();
    index!.set(file, byName);
    byName.set(name, (byName.get(name) ?? new Set()).add(user));
  };
  for (const user of files.values()) {
    if (user.passThrough) continue; // its importers are counted at the files it passes them on to
    for (const e of user.edges) {
      if (e.reexport) continue;
      const names = namesOf(e);
      if (!names.length || e.names?.includes('*')) add(e.to, '*', user.path);
      for (const name of names) {
        const origin = nameOrigin({ files }, e.to, name);
        add(origin?.file ?? e.to, origin?.name ?? name, user.path);
      }
    }
  }
  usersByGraph.set(graph, index);
  return index;
}

/**
 * Whether a file reaches I/O within `IO_HOPS` imports: through an import of an I/O package or an I/O global (nearest
 * first), or else by being or importing a file in an I/O folder such as `infra`.
 */
export function reachesIo(files: Files, config: Pick<PlumblineConfig, 'io'>, file: string): IoReach | undefined {
  const patterns = [...DEFAULT_IO_PACKAGES, ...config.io];
  const paths = new Map<string, string[]>([[file, [file]]]);
  let level = [file];
  for (let hop = 0; hop <= IO_HOPS && level.length; hop++) {
    for (const path of level) {
      const ref = files.get(path)?.external.find((r) => !onlyTypes(r) && isIoPackage(r.specifier, patterns));
      if (ref) return { what: ref.specifier, through: paths.get(path)! };
      const global = files.get(path)?.ioGlobals[0];
      if (global) return { what: global, through: paths.get(path)!, global: true };
    }
    if (hop === IO_HOPS) break;
    const next: string[] = [];
    for (const path of level) {
      for (const edge of files.get(path)?.edges ?? []) {
        const { to } = edge;
        if (onlyTypes(edge) || paths.has(to)) continue;
        paths.set(to, [...paths.get(path)!, to]);
        next.push(to);
      }
    }
    level = next;
  }
  for (const [path, through] of paths) {
    const folder = ioFolder(path);
    if (folder) return { what: folder, through, byPath: true };
  }
  return undefined;
}

/** An import that names only types brings in no code, so it does no I/O. */
const onlyTypes = (ref: ImportRef) => !!ref.types?.length && ref.types.length === ref.names?.length;

/** Whether an import specifier names an I/O package or something below it (`node:` left out). */
export function isIoPackage(specifier: string, patterns: readonly string[]): boolean {
  const name = specifier.replace(/^node:/, '');
  return patterns.some((p) => name === p || ['/', '.', ':'].some((sep) => name.startsWith(p + sep))
    || (hasGlob(p) && (matchGlob(p, name) || matchGlob(`${p}/**`, name))));
}

/** Whether a path is in, or is, an I/O folder such as `src/infra`. */
export const inIoFolder = (path: string): boolean => path.split('/').some((p) => IO_FOLDERS.has(p));

/** The leading folders of a path up to an I/O folder (`src/infra` for src/infra/db.ts), if it has one. */
function ioFolder(path: string): string | undefined {
  const parts = path.split('/').slice(0, -1);
  const at = parts.findIndex((p) => IO_FOLDERS.has(p));
  return at === -1 ? undefined : parts.slice(0, at + 1).join('/');
}
