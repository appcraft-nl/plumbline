const cache = new Map<string, RegExp>();

/** Minimal glob matcher: `**` (any path), `*` (any chars except `/`), `?` (one char). */
export function globToRegExp(glob: string): RegExp {
  let re = cache.get(glob);
  if (re) return re;
  let src = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          src += '(?:.*/)?';
        } else {
          src += '.*';
        }
      } else {
        src += '[^/]*';
      }
    } else if (c === '?') {
      src += '[^/]';
    } else {
      src += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  re = new RegExp(`^${src}$`);
  cache.set(glob, re);
  return re;
}

export function matchGlob(glob: string, value: string): boolean {
  return globToRegExp(glob).test(value);
}

export function hasGlob(s: string): boolean {
  return /[*?]/.test(s);
}

/** True for a project-relative path or a descendant of it. */
export function containsPath(parent: string, path: string): boolean {
  return parent === '.' || path === parent || path.startsWith(`${parent}/`);
}

/** Whether `pattern` covers a path: the same path, anything below it, or a match of its glob. */
export function covers(pattern: string, path: string): boolean {
  if (pattern !== '.' && hasGlob(pattern)) return matchGlob(pattern, path) || matchGlob(`${pattern}/**`, path);
  return containsPath(pattern, path);
}
