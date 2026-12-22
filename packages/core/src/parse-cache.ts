// Imports found in a file depend only on its content and the parser, so they can outlive the process: a one-shot
// command (the edit hook) then parses only the files that changed since its last run.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { sparseFileMetadata, type ParsedSource } from './language.js';

/** Parse results by project-relative path and content hash. */
export interface ParseCache {
  get(path: string, hash: string): ParsedSource | undefined;
  set(path: string, hash: string, parsed: ParsedSource): void;
}

/** Bump when the format or recorded parse facts change. */
const VERSION = 8;

/** Reject incomplete or corrupt entries so the source can be parsed again. */
const strings = (value: unknown) => Array.isArray(value) && value.every(name => typeof name === 'string');
const pairs = (value: unknown) => Array.isArray(value) && value.every(pair => strings(pair) && pair.length === 2);
const optional = (value: unknown, valid: (value: unknown) => boolean) => value === undefined || valid(value);
const boolean = (value: unknown) => typeof value === 'boolean';

function validParsedSource(parsed: ParsedSource | undefined): parsed is ParsedSource {
  return !!parsed && Array.isArray(parsed.imports) && strings(parsed.declares)
    && parsed.imports.every(ref => ref && typeof ref.specifier === 'string' && Number.isInteger(ref.line) && ref.line >= 1
      && optional(ref.names, strings) && optional(ref.types, strings) && optional(ref.scope, strings)
      && optional(ref.reexportAs, pairs) && optional(ref.forwardedAs, pairs)
      && optional(ref.reference, boolean) && optional(ref.reexport, boolean))
    && optional(parsed.exports, strings) && optional(parsed.types, strings)
    && optional(parsed.localUses, strings) && optional(parsed.ioGlobals, strings) && optional(parsed.passThrough, boolean);
}

interface Entry {
  hash: string;
  parsed: ParsedSource;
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
      if (data.version === VERSION && data.fingerprint === fingerprint && data.files && typeof data.files === 'object' && !Array.isArray(data.files)) stored = data.files;
    } catch {
      // Missing or unreadable: start empty.
    }
    return new FileParseCache(file, fingerprint, stored);
  }

  get(path: string, hash: string): ParsedSource | undefined {
    const entry = this.stored[path];
    if (entry?.hash !== hash || !validParsedSource(entry.parsed)) return undefined;
    this.used[path] = entry;
    return entry.parsed;
  }

  set(path: string, hash: string, { imports, declares, ...metadata }: ParsedSource): void {
    this.used[path] = { hash, parsed: { imports, declares, ...sparseFileMetadata(metadata) } };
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
