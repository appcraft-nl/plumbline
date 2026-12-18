// Imports found in a file depend only on its content and the parser, so they can outlive the process: a one-shot
// command (the edit hook) then parses only the files that changed since its last run.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { ImportRef } from './language.js';

/** Parse results by project-relative path and content hash. */
export interface ParseCache {
  get(path: string, hash: string): ImportRef[] | undefined;
  set(path: string, hash: string, imports: ImportRef[]): void;
}

interface CacheFile {
  fingerprint: string;
  files: Record<string, [hash: string, imports: ImportRef[]]>;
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

  get(path: string, hash: string): ImportRef[] | undefined {
    const entry = this.stored[path];
    if (entry?.[0] !== hash) return undefined;
    this.used[path] = entry;
    return entry[1];
  }

  set(path: string, hash: string, imports: ImportRef[]): void {
    this.used[path] = [hash, imports];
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
