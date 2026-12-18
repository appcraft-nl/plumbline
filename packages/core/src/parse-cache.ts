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

interface CacheFile {
  fingerprint: string;
  /** Declarations are left out when a file has none, which is most files. */
  files: Record<string, [hash: string, imports: ImportRef[], declares?: string[]]>;
}

/** A ParseCache in one JSON file. Entries from another `fingerprint` (another parser build) are ignored. */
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
      if (data.fingerprint === fingerprint && data.files) stored = data.files;
    } catch {
      // Missing or unreadable: start empty.
    }
    return new FileParseCache(file, fingerprint, stored);
  }

  get(path: string, hash: string): ParsedSource | undefined {
    const entry = this.stored[path];
    if (entry?.[0] !== hash) return undefined;
    this.used[path] = entry;
    return { imports: entry[1], declares: entry[2] ?? [] };
  }

  set(path: string, hash: string, { imports, declares }: ParsedSource): void {
    this.used[path] = declares.length ? [hash, imports, declares] : [hash, imports];
    this.changed = true;
  }

  /** Writes the file when anything changed (atomically: concurrent runs each leave a whole file). */
  save(): void {
    if (!this.changed && Object.keys(this.used).length === Object.keys(this.stored).length) return;
    const data: CacheFile = { fingerprint: this.fingerprint, files: this.used };
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, this.file);
  }
}
