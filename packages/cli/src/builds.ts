// What this installation of Plumbline runs, for telling builds apart (live servers, the parse cache).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FileParseCache } from '@plumbline/core';
import { filesStamp } from './live/files.js';

// The code a server runs: what this package and the @plumbline packages it uses ship (their package.json `files`:
// dist plus files read at runtime, such as viz/page and lang-*/queries). A rebuild makes another version, so
// `watch --detach` replaces an older server and a running one restarts itself.
export const builds = (): string[] => {
  const shipped = (dir: string): string[] => {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return (pkg.files as string[]).map((f) => join(dir, f)).filter((p) => existsSync(p));
  };
  const cli = dirname(dirname(fileURLToPath(import.meta.url)));
  const deps = Object.keys(JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8')).dependencies);
  const dirs = deps.filter((d) => d.startsWith('@plumbline/')).map((d) => dirname(dirname(fileURLToPath(import.meta.resolve(d)))));
  return [cli, ...dirs].flatMap(shipped);
};

/**
 * The parse cache for a project root, in the temp folder. Keyed by the build's file stamp (cheap: no hashing), so a
 * rebuild or upgrade starts it over.
 */
export function parseCacheFor(root: string): FileParseCache {
  const id = createHash('sha1').update(root).digest('hex').slice(0, 12);
  const stamp = filesStamp(builds()) ?? String(Math.random()); // mid-build: don't trust or reuse anything
  return FileParseCache.load(join(tmpdir(), `plumbline-parse-${id}.json`), createHash('sha1').update(stamp).digest('hex'));
}
