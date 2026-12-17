// What a server runs, as a fingerprint: a hash that changes with a rebuild (part of its version) and a cheap stamp to
// notice that change while it runs. Type declarations and source maps don't run, so they don't count.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const skipped = (name: string) => name.startsWith('.') || name === 'node_modules' || /\.d\.[mc]?ts$|\.map$/.test(name);

// Every file under `paths` (files or folders), sorted.
function listFiles(paths: string[]): string[] {
  const out: string[] = [];
  const walk = (p: string) => {
    if (statSync(p).isFile()) return void out.push(p);
    for (const e of readdirSync(p, { withFileTypes: true }))
      if (!skipped(e.name) && (e.isDirectory() || e.isFile())) walk(join(p, e.name));
  };
  paths.forEach(walk);
  return out.sort();
}

/** Cheap: each file's path, size and modification time. Null while a file is missing (mid-build). */
export function filesStamp(paths: string[]): string | null {
  try {
    return listFiles(paths)
      .map((p) => {
        const s = statSync(p);
        return `${p}:${s.size}:${s.mtimeMs}`;
      })
      .join('|');
  } catch {
    return null;
  }
}

/** A hash of every file's path and content: equal only for the same build. */
export function filesHash(paths: string[]): string {
  const h = createHash('sha1');
  for (const p of listFiles(paths)) h.update(p + '\0').update(readFileSync(p)).update('\0');
  return h.digest('hex').slice(0, 16);
}
