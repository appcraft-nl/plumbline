// What changed since the last commit, from Git: the lines `git diff HEAD` shows as added, and files Git does not track.
import { spawnSync } from 'node:child_process';
import type { Changes } from '@plumbline/core';

/**
 * Lines added since HEAD by path relative to `root`, staged or not. Undefined when `root` is not in a Git work tree,
 * has no commit yet, or Git is not installed: then nothing can be told apart.
 */
export function gitChanges(root: string): Changes | undefined {
  const git = (...args: string[]) => spawnSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 256 << 20 });
  const diff = git('diff', 'HEAD', '--relative', '--no-ext-diff', '--no-color', '--no-renames', '--raw', '-z', '-U0', '--src-prefix=a/', '--dst-prefix=b/');
  if (diff.error || diff.status !== 0) return undefined;
  const untracked = git('ls-files', '--others', '--exclude-standard', '-z');
  if (untracked.error || untracked.status !== 0) return undefined;
  const changes = new Map<string, Set<number> | 'all'>();
  // With --raw -z, Git emits unquoted paths in patch order before the patch itself.
  const records = diff.stdout.split('\0');
  const patch = records.pop()!;
  const paths: (string | undefined)[] = [];
  for (let i = 0; i + 1 < records.length; i += 2) {
    paths.push(records[i]!.endsWith(' D') ? undefined : records[i + 1]);
  }
  let lines: Set<number> | undefined;
  let index = 0;
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) {
      const path = paths[index++];
      lines = path === undefined ? undefined : new Set();
      if (lines && path !== undefined) changes.set(path, lines);
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!hunk || !lines) continue;
    const start = Number(hunk[1]);
    const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
    for (let i = start; i < start + count; i++) lines.add(i);
  }
  for (const path of untracked.stdout.split('\0')) if (path) changes.set(path, 'all');
  return changes;
}
