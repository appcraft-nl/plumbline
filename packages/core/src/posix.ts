// Project-relative paths are POSIX ('/'-separated) on every platform.
import { isAbsolute, relative, sep } from 'node:path';

export const toPosix = (p: string) => p.split(sep).join('/');

/** `path` relative to `root` in POSIX form ('' for the root itself), or undefined when it lies outside `root`. */
export function relativeInside(root: string, path: string): string | undefined {
  const rel = toPosix(relative(root, path));
  return rel === '..' || rel.startsWith('../') || isAbsolute(rel) ? undefined : rel;
}
