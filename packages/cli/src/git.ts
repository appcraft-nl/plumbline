// What changed since the last commit, from Git: the lines `git diff HEAD` shows as added, and files Git does not track.
import { spawnSync } from 'node:child_process';
import type { Changes } from '@plumbline/core';

/**
 * Lines added since HEAD by path relative to `root`, staged or not. Undefined when `root` is not in a Git work tree,
 * has no commit yet, or Git is not installed: then nothing can be told apart.
 */
export function gitChanges(root: string): Changes | undefined {
  const git = (...args: string[]) => spawnSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 256 << 20 });
  const diff = git('diff', 'HEAD', '--relative', '--no-ext-diff', '--no-color', '--no-renames', '-U0', '--src-prefix=a/', '--dst-prefix=b/');
  if (diff.error || diff.status !== 0) return undefined;
  const untracked = git('ls-files', '--others', '--exclude-standard');
  if (untracked.error || untracked.status !== 0) return undefined;
  const changes = new Map<string, Set<number> | 'all'>();
  let lines: Set<number> | undefined;
  for (const line of diff.stdout.split('\n')) {
    if (line.startsWith('+++ ')) {
      const path = line.slice(4);
      lines = path.startsWith('b/') ? new Set() : undefined; // `+++ /dev/null`: the file was deleted
      if (lines) changes.set(path.slice(2), lines);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk || !lines) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    for (let i = start; i < start + count; i++) lines.add(i);
  }
  for (const path of untracked.stdout.split('\n')) if (path) changes.set(path, 'all');
  return changes;
}
