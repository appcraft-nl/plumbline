import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { CONFIG_FILES, DEFAULT_EXCLUDE_DIRS, loadConfig, type PlumblineConfig } from './config.js';
import type { ImportRef, LanguagePlugin, ResolveContext } from './language.js';
import { isIncluded, moduleOf } from './modules.js';
import { extractImports } from './parser.js';

/** A resolved dependency from one project file to another. */
export interface Edge {
  from: string;
  to: string;
  specifier: string;
  line: number;
}

export interface FileFacts {
  path: string;
  language: string;
  module: string;
  hash: string;
  imports: ImportRef[];
  edges: Edge[];
  /** Imports that did not resolve to a project file (packages, stdlib, or broken). */
  external: ImportRef[];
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
}

const toPosix = (p: string) => p.split(sep).join('/');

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
  private readonly configPath?: string;

  constructor(root: string, options: ProjectOptions) {
    this.root = resolve(root);
    this.plugins = options.plugins;
    this.configPath = options.configPath ? resolve(options.configPath) : undefined;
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
   * Only changed files are re-parsed. Adding or removing a file can change how other
   * files' imports resolve, so then every file is re-resolved (cheap: no parsing).
   */
  async update(changedPaths: Iterable<string>): Promise<UpdateResult> {
    const t0 = performance.now();
    const parsed: string[] = [];
    const removed: string[] = [];
    let configChanged = false;
    let setChanged = false;
    const pluginConfigFiles = new Set(this.plugins.flatMap((p) => p.configFiles ?? []));

    for (const p of changedPaths) {
      const rel = toPosix(relative(this.root, resolve(this.root, p)));
      if (rel.startsWith('..')) continue;
      const name = basename(rel);
      if (rel === '.plumbline-config-reload') {
        configChanged = true;
        continue;
      }
      if (CONFIG_FILES.includes(rel) || (this.configPath && resolve(this.root, rel) === this.configPath)) {
        this.config = loadConfig(this.root, this.configPath);
        configChanged = true;
        continue;
      }
      if (pluginConfigFiles.has(name)) configChanged = true;
      const handled = this.isSourceFile(rel);
      const exists = handled && existsSync(join(this.root, rel));
      if (exists) {
        const isNew = !this.files.has(rel);
        if (await this.parseFile(rel)) {
          parsed.push(rel);
          if (isNew) setChanged = true;
        }
      } else if (this.files.delete(rel)) {
        removed.push(rel);
        setChanged = true;
      }
    }

    if (configChanged) {
      // Explicit module mapping or include/exclude may have changed: rescan the file set.
      for (const rel of [...this.files.keys()]) if (!this.isSourceFile(rel)) this.files.delete(rel);
      for (const rel of this.walk()) if (!this.files.has(rel) && (await this.parseFile(rel))) parsed.push(rel);
      this.setupPlugins();
    }
    let resolved = 0;
    if (configChanged || setChanged) {
      this.resolveAll();
      resolved = this.files.size;
    } else {
      for (const rel of parsed) this.resolveFile(this.files.get(rel)!);
      resolved = parsed.length;
    }
    return { parsed, removed, resolved, configChanged, ms: performance.now() - t0 };
  }

  /** Replaces the configuration in memory (not on disk) and re-evaluates every file. */
  async setConfig(config: PlumblineConfig): Promise<void> {
    this.config = config;
    await this.update(['.plumbline-config-reload']);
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
    return this.byExt.has(extname(rel)) && !rel.split('/').some((d) => DEFAULT_EXCLUDE_DIRS.has(d) || d.startsWith('.')) && isIncluded(rel, this.config);
  }

  private context(): ResolveContext {
    const root = this.root;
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
    };
  }

  private setupPlugins(): void {
    const ctx = this.context();
    for (const p of this.plugins) this.pluginState.set(p.id, p.setup?.(ctx));
  }

  private resolveAll(): void {
    const ctx = this.context();
    for (const f of this.files.values()) this.resolveFile(f, ctx);
  }

  private resolveFile(f: FileFacts, ctx: ResolveContext = this.context()): void {
    const plugin = this.byExt.get(extname(f.path))!;
    const state = this.pluginState.get(plugin.id);
    f.module = moduleOf(f.path, this.config);
    f.edges = [];
    f.external = [];
    for (const ref of f.imports) {
      const targets = plugin.resolve(ref, f.path, ctx, state).filter((t) => t !== f.path && ctx.files.has(t));
      if (targets.length === 0) f.external.push(ref);
      for (const to of new Set(targets)) f.edges.push({ from: f.path, to, specifier: ref.specifier, line: ref.line });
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
    const imports = await extractImports(plugin, ext, source);
    this.files.set(rel, {
      path: rel,
      language: plugin.id,
      module: moduleOf(rel, this.config),
      hash,
      imports,
      edges: existing?.edges ?? [],
      external: existing?.external ?? [],
    });
    return true;
  }

  private walk(): string[] {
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
          if (DEFAULT_EXCLUDE_DIRS.has(e.name) || e.name.startsWith('.')) continue;
          visit(join(absDir, e.name));
        } else if (e.isFile()) {
          const rel = toPosix(relative(this.root, join(absDir, e.name)));
          if (this.isSourceFile(rel)) out.push(rel);
        }
      }
    };
    const roots = this.config.include.map((inc) => join(this.root, inc));
    for (const r of roots) {
      if (!existsSync(r)) continue;
      if (statSync(r).isFile()) {
        const rel = toPosix(relative(this.root, r));
        if (this.isSourceFile(rel)) out.push(rel);
      } else visit(r);
    }
    return [...new Set(out)].sort();
  }
}
