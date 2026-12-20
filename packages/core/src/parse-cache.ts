// Imports found in a file depend only on its content and the parser, so they can outlive the process: a one-shot
// command (the edit hook) then parses only the files that changed since its last run.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { ImportRef } from './language.js';
import type { ParsedSource } from './parser.js';

/** Parse results by project-relative path and content hash. */
export interface ParseCache {
  get(path: string, hash: string): ParsedSource | undefined;
  set(path: string, hash: string, parsed: ParsedSource): void;
}

/**
 * The shape of what is cached. Bump it when parsing records something new (2: pass-through files and re-exports;
 * 3: imported and exported names; 4: members used on namespace imports and forwarding functions; 5: type-only names and exports a file uses itself), so a
 * cache written before is not read as if those facts were absent.
 */
const VERSION = 5;

/** One file's parse result. Declarations, exports, types, local uses and the pass-through flag are left out when empty or false. */
interface Entry {
  hash: string;
  imports: ImportRef[];
  declares?: string[];
  exports?: string[];
  types?: string[];
  localUses?: string[];
  passThrough?: 1;
}

interface CacheFile {
  version: number;
  fingerprint: string;
  files: Record<string, Entry>;
}

/** A ParseCache in one JSON file. Entries from another `fingerprint` (another parser build) or `VERSION` are ignored. */
export class FileParseCache implements ParseCache {
  /** What save() writes: the entries looked up or added in this run, so files that are gone drop out. */
  private readonly used: CacheFile['files'] = {};
  private changed = false;

  private constructor(
    private readonly file: string,
    private readonly fingerprint: string,
    private readonly stored: CacheFile['files'],
  ) {}

  static load(file: string, fingerprint: string): FileParseCache {
    let stored: CacheFile['files'] = {};
    try {
      const data = JSON.parse(readFileSync(file, 'utf8')) as CacheFile;
      if (data.version === VERSION && data.fingerprint === fingerprint && data.files) stored = data.files;
    } catch {
      // Missing or unreadable: start empty.
    }
    return new FileParseCache(file, fingerprint, stored);
  }

  get(path: string, hash: string): ParsedSource | undefined {
    const entry = this.stored[path];
    if (entry?.hash !== hash) return undefined;
    this.used[path] = entry;
    return {
      imports: entry.imports, declares: entry.declares ?? [], ...(entry.exports ? { exports: entry.exports } : {}),
      ...(entry.types ? { types: entry.types } : {}), ...(entry.localUses ? { localUses: entry.localUses } : {}),
      ...(entry.passThrough ? { passThrough: true } : {}),
    };
  }

  set(path: string, hash: string, { imports, declares, exports, types, localUses, passThrough }: ParsedSource): void {
    this.used[path] = {
      hash, imports, ...(declares.length ? { declares } : {}), ...(exports?.length ? { exports } : {}), ...(types?.length ? { types } : {}),
      ...(localUses?.length ? { localUses } : {}), ...(passThrough ? { passThrough: 1 } : {}),
    };
    this.changed = true;
  }

  /** Writes the file when anything changed (atomically: concurrent runs each leave a whole file). */
  save(): void {
    if (!this.changed && Object.keys(this.used).length === Object.keys(this.stored).length) return;
    const data: CacheFile = { version: VERSION, fingerprint: this.fingerprint, files: this.used };
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, this.file);
  }
}
