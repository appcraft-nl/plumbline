import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { CONFIG_FILES, isSkippedDir, loadConfig, type PlumblineConfig } from './config.js';
import { normalizeParsedSource, type ParsedSource, type ImportRef, type LanguagePlugin, type ResolveContext } from './language.js';
import { covers, isExcluded, moduleOf } from './modules.js';
import type { ParseCache } from './parse-cache.js';
import { parseSource } from './parser.js';
import { relativeInside, toPosix } from './posix.js';

/** A resolved dependency from one project file to another. */
export interface Edge {
  from: string;
  to: string;
  specifier: string;
  line: number;
  /** The import re-exports what it imports (`export … from`). */
  reexport?: boolean;
  /** What the import names (see `ImportRef.names`); on a `via` edge, the names as the file at `to` exports them. */
  names?: string[];
  /** Of `names`, those imported for their type only (see `ImportRef.types`). */
  types?: string[];
  /** Imported names the importing file exports again (see `ImportRef.reexportAs`). */
  reexportAs?: [exported: string, imported: string][];
  /** Exported functions of the importing file that only call an imported name (see `ImportRef.forwardedAs`). */
  forwardedAs?: [exported: string, imported: string][];
  /**
   * Pass-through files the import goes through to reach `to`, in order; the first is what it imports. Only on the
   * edges that rules are checked against (`ModuleGraph.forwarded`), never on a file's own edges.
   */
  via?: string[];
}

/** How an edge is shown to people and agents: `from:line -> to`, or `from:line -> via -> to`. */
export const formatEdge = (e: Pick<Edge, 'from' | 'to' | 'line' | 'via'>) => [`${e.from}:${e.line}`, ...(e.via ?? []), e.to].join(' -> ');

export interface FileFacts extends Required<ParsedSource> {
  path: string;
  module: string;
  hash: string;
  edges: Edge[];
  /** Imports that did not resolve to a project file (packages, stdlib, or broken). */
  external: ImportRef[];
  /** Its language plugin reports imports but no facts about the file itself (exports, own uses, I/O globals). */
  importsOnly: boolean;
}

export interface UpdateResult {
  /** Files re-parsed because their content changed. */
  parsed: string[];
  removed: string[];
  /** Number of files whose imports were resolved again. */
  resolved: number;
  /** True when a config change forced a full re-resolve. */
  configChanged: boolean;
  ms: number;
}

export interface ProjectOptions {
  plugins: LanguagePlugin[];
  /** Path of the architecture file; found automatically when omitted. */
  configPath?: string;
  /** Parse results kept across runs; a file whose content is unchanged is not parsed again. */
  parseCache?: ParseCache;
}

/**
 * The live model of a codebase: per-file import facts plus resolved edges.
 * Build it once with `scan()`, then keep it current with `update(paths)`.
 */
export class Project {
  readonly root: string;
  config: PlumblineConfig;
  readonly files = new Map<string, FileFacts>();
  private readonly plugins: LanguagePlugin[];
  private readonly byExt = new Map<string, LanguagePlugin>();
  private readonly pluginState = new Map<string, unknown>();
  private readonly pluginConfigPaths = new Set<string>();
  private readonly configPath?: string;
  private readonly parseCache?: ParseCache;

  constructor(root: string, options: ProjectOptions) {
    this.root = resolve(root);
    this.plugins = options.plugins;
    this.configPath = options.configPath ? resolve(options.configPath) : undefined;
    this.parseCache = options.parseCache;
    for (const p of this.plugins) for (const ext of p.extensions) this.byExt.set(ext, p);
    this.config = loadConfig(this.root, this.configPath);
  }

  static async open(root: string, options: ProjectOptions): Promise<Project> {
    const project = new Project(root, options);
    await project.scan();
    return project;
  }

  /** Full scan: walk the tree, parse every source file and resolve all imports. */
  async scan(): Promise<UpdateResult> {
    const t0 = performance.now();
    this.files.clear();
    const paths = this.walk();
    const parsed: string[] = [];
    for (const rel of paths) if (await this.parseFile(rel)) parsed.push(rel);
    this.setupPlugins();
    this.resolveAll();
    return { parsed, removed: [], resolved: this.files.size, configChanged: true, ms: performance.now() - t0 };
  }

  /**
   * Incremental update after files changed on disk (created, modified or deleted).
   * Only changed files are re-parsed. Adding or removing a file, or changing what a file declares, can change how
   * other files' imports resolve, so then every file is re-resolved (cheap: no parsing).
   */
  async update(changedPaths: Iterable<string>): Promise<UpdateResult> {
    const t0 = performance.now();
    const parsed: string[] = [];
    const removed: string[] = [];
    let configChanged = false;
    let setChanged = false;
    const pluginConfigFiles = new Set(this.plugins.flatMap((p) => p.configFiles ?? []));

    const paths = new Set<string>();
    for (const p of changedPaths) {
      const rel = relativeInside(this.root, resolve(this.root, p));
      if (rel === undefined) continue;
      paths.add(rel);
      const directory = fileStat(join(this.root, rel))?.isDirectory();
      if (directory || !this.files.has(rel)) {
        const prefix = rel ? rel + '/' : '';
        for (const file of this.files.keys()) if (file.startsWith(prefix)) paths.add(file);
        for (const file of this.pluginConfigPaths) if (file.startsWith(prefix)) paths.add(file);
      }
      if (directory
        && !rel.split('/').some(isSkippedDir) && !isExcluded(rel, this.config)) {
        for (const file of this.walk(join(this.root, rel))) paths.add(file);
      }
    }

    // Reject invalid architecture edits before mutating source facts for the batch.
    for (const rel of paths) {
      if (CONFIG_FILES.includes(rel) || (this.configPath && resolve(this.root, rel) === this.configPath)) {
        this.config = loadConfig(this.root, this.configPath);
        configChanged = true;
        break;
      }
    }
    for (const rel of paths) {
      const name = basename(rel);
      if (CONFIG_FILES.includes(rel) || (this.configPath && resolve(this.root, rel) === this.configPath)) {
        continue;
      }
      if (pluginConfigFiles.has(name) || this.pluginConfigPaths.has(rel)) configChanged = true;
      const handled = this.isSourceFile(rel);
      const exists = handled && fileStat(join(this.root, rel))?.isFile();
      if (exists) {
        const before = this.files.get(rel)?.declares;
        if (await this.parseFile(rel)) {
          parsed.push(rel);
          if (!before || !sameList(before, this.files.get(rel)!.declares)) setChanged = true;
        }
      } else if (this.files.delete(rel)) {
        removed.push(rel);
        setChanged = true;
      }
    }

    if (configChanged) parsed.push(...(await this.reconfigure()));
    else if (setChanged) this.setupPlugins();
    if (configChanged || setChanged) {
      this.resolveAll();
    } else {
      const contexts = this.contexts();
      for (const rel of parsed) this.resolveFile(this.files.get(rel)!, contexts.get(this.byExt.get(extname(rel))!)!);
    }
    const resolved = configChanged || setChanged ? this.files.size : parsed.length;
    return { parsed, removed, resolved, configChanged, ms: performance.now() - t0 };
  }

  /** Replaces the configuration in memory (not on disk) and re-evaluates every file. */
  async setConfig(config: PlumblineConfig): Promise<void> {
    this.config = config;
    await this.reconfigure();
    this.resolveAll();
  }

  /**
   * Declared paths or exclusions may have changed: drops files no longer analysed, parses new ones and
   * re-runs plugin setup. Returns the newly parsed files.
   */
  private async reconfigure(): Promise<string[]> {
    const parsed: string[] = [];
    for (const rel of [...this.files.keys()]) if (!this.isSourceFile(rel)) this.files.delete(rel);
    for (const rel of this.walk()) if (!this.files.has(rel) && (await this.parseFile(rel))) parsed.push(rel);
    this.setupPlugins();
    return parsed;
  }

  /** Every resolved edge in the project. */
  edges(): Edge[] {
    const out: Edge[] = [];
    for (const f of this.files.values()) out.push(...f.edges);
    return out;
  }

  moduleOf(file: string): string {
    return this.files.get(file)?.module ?? moduleOf(file, this.config);
  }

  /** Extensions this project can analyse. */
  get extensions(): string[] {
    return [...this.byExt.keys()];
  }

  isSourceFile(rel: string): boolean {
    const plugin = this.byExt.get(extname(rel));
    return !!plugin
      && !rel.split('/').some(isSkippedDir)
      && !plugin.testPatterns?.some((pattern) => covers(pattern, rel))
      && !isExcluded(rel, this.config);
  }

  private context(): ResolveContext {
    const root = this.root;
    let declared: Map<string, string[]> | undefined;
    return {
      root,
      files: new Set(this.files.keys()),
      readFile(rel) {
        try {
          return readFileSync(join(root, rel), 'utf8');
        } catch {
          return undefined;
        }
      },
      declaredBy: (name) => {
        if (!declared) {
          declared = new Map();
          for (const f of this.files.values()) {
            for (const d of f.declares) {
              let paths = declared.get(d);
              if (!paths) declared.set(d, paths = []);
              paths.push(f.path);
            }
          }
        }
        return declared.get(name) ?? [];
      },
    };
  }

  private contexts(): Map<LanguagePlugin, ResolveContext> {
    const ctx = this.context();
    return new Map(this.plugins.map(p => [p, {
      ...ctx,
      declaredBy: (name: string) => ctx.declaredBy(name).filter(file => this.byExt.get(extname(file)) === p),
    }]));
  }

  private setupPlugins(): void {
    this.pluginConfigPaths.clear();
    for (const [p, ctx] of this.contexts()) {
      this.pluginState.set(p.id, p.setup?.({
        ...ctx,
        readFile: (path) => {
          const rel = relativeInside(this.root, resolve(this.root, path));
          if (rel !== undefined) this.pluginConfigPaths.add(rel);
          return ctx.readFile(path);
        },
      }));
    }
  }

  private resolveAll(): void {
    const contexts = this.contexts();
    for (const f of this.files.values()) this.resolveFile(f, contexts.get(this.byExt.get(extname(f.path))!)!);
  }

  private resolveFile(f: FileFacts, ctx: ResolveContext): void {
    const plugin = this.byExt.get(extname(f.path))!;
    const state = this.pluginState.get(plugin.id);
    f.module = moduleOf(f.path, this.config);
    f.edges = [];
    f.external = [];
    for (const ref of f.imports) {
      const targets = plugin.resolve(ref, f.path, ctx, state).filter((t) => t !== f.path && ctx.files.has(t));
      if (targets.length === 0 && !ref.reference) f.external.push(ref);
      const extra = {
        ...(ref.reexport ? { reexport: true } : {}), ...(ref.names ? { names: ref.names } : {}), ...(ref.types ? { types: ref.types } : {}),
        ...(ref.reexportAs ? { reexportAs: ref.reexportAs } : {}),
        ...(ref.forwardedAs ? { forwardedAs: ref.forwardedAs } : {}),
      };
      for (const to of new Set(targets)) f.edges.push({ from: f.path, to, specifier: ref.specifier, line: ref.line, ...extra });
    }
  }

  /** Reads and parses a file. Returns false when the content hash is unchanged. */
  private async parseFile(rel: string): Promise<boolean> {
    let source: string;
    try {
      source = readFileSync(join(this.root, rel), 'utf8');
    } catch {
      return false;
    }
    const hash = createHash('sha1').update(source).digest('hex');
    const existing = this.files.get(rel);
    if (existing?.hash === hash) return false;
    const ext = extname(rel);
    const plugin = this.byExt.get(ext)!;
    let found = this.parseCache?.get(rel, hash);
    if (!found) {
      found = await parseSource(plugin, ext, source);
      this.parseCache?.set(rel, hash, found);
    }
    this.files.set(rel, {
      path: rel,
      module: moduleOf(rel, this.config),
      hash,
      ...normalizeParsedSource(found),
      edges: existing?.edges ?? [],
      external: existing?.external ?? [],
      importsOnly: !plugin.fileFacts && !plugin.localUses,
    });
    return true;
  }

  private walk(start = this.root): string[] {
    const out: string[] = [];
    const visit = (absDir: string) => {
      let entries;
      try {
        entries = readdirSync(absDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.isDirectory()) {
          if (isSkippedDir(e.name)) continue;
          const dir = join(absDir, e.name);
          if (!isExcluded(toPosix(relative(this.root, dir)), this.config)) visit(dir);
        } else if (e.isFile()) {
          const rel = toPosix(relative(this.root, join(absDir, e.name)));
          if (this.isSourceFile(rel)) out.push(rel);
        }
      }
    };
    visit(start);
    return out.sort();
  }
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** A path may disappear or have an ancestor replaced with a file during a watcher batch. */
function fileStat(path: string) {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOTDIR') return undefined;
    throw error;
  }
}
