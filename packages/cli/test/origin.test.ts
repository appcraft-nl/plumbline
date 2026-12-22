// Which violations an agent's change introduced, and which were there at the last commit: the first are its to fix,
// the others only to report. Marked from the lines `git diff HEAD` shows as added, and from files Git does not track.
import { spawnSync } from 'node:child_process';
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '@plumbline/mcp';
import { gitChanges } from '../src/git.js';
import { openProject } from '../src/index.js';
import { bin, example, tempDir } from './helpers.js';

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const git = (...args: string[]) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@localhost', ...args], { cwd: dir, encoding: 'utf8' });

/** The TypeScript example, committed, then changed by an "agent": a new rule violation and an edit near an old one. */
function changedShop(commit = true) {
  dir = tempDir('origin');
  cpSync(example('ts-shop'), dir, { recursive: true });
  git('init', '-q');
  if (commit) {
    git('add', '-A');
    git('commit', '-qm', 'start');
  }
  writeFileSync(join(dir, 'src/ui/Summary.tsx'), "import { price } from '../domain/pricing';\nexport const Summary = () => price(10);\n");
  // A comment above the deliberate violation changes the file, not the import.
  writeFileSync(join(dir, 'src/domain/order.ts'), `// Orders.\n${readFileSync(join(dir, 'src/domain/order.ts'), 'utf8')}`);
}

type Marked = { kind: string; origin?: string; introducedEdges?: { from: string; line: number }[] };
const marks = (violations: Marked[]) => violations.map((v) => [v.kind, v.origin, v.introducedEdges?.map((e) => `${e.from}:${e.line}`)]);

describe('introduced and existing violations', () => {
  it('come from the lines added since HEAD and the files Git does not track', () => {
    changedShop();
    const changes = gitChanges(dir)!;
    expect(changes.get('src/ui/Summary.tsx')).toBe('all');
    expect([...(changes.get('src/domain/order.ts') as Set<number>)]).toEqual([1]);
    expect(changes.has('src/ui/App.tsx')).toBe(false);
  });

  it('keeps exact paths for tracked and untracked files with unusual names', () => {
    dir = tempDir('origin-paths');
    git('init', '-q');
    for (const path of ['with space.ts', 'with\ttab.ts', 'with\nnewline.ts']) writeFileSync(join(dir, path), 'export {};\n');
    git('add', '-A');
    git('commit', '-qm', 'start');
    for (const path of ['with space.ts', 'with\ttab.ts', 'with\nnewline.ts']) writeFileSync(join(dir, path), 'export {};\nimport "./other";\n');
    writeFileSync(join(dir, 'new\tfile.ts'), 'export {};\n');
    const changes = gitChanges(dir)!;
    for (const path of ['with space.ts', 'with\ttab.ts', 'with\nnewline.ts']) expect(changes.get(path)).toEqual(new Set([2]));
    expect(changes.get('new\tfile.ts')).toBe('all');
  });

  it('are marked by plumbline check', () => {
    changedShop();
    const json = JSON.parse(spawnSync(process.execPath, [bin, 'check', '--json'], { cwd: dir, encoding: 'utf8' }).stdout);
    expect(marks(json.violations)).toEqual([
      ['layer', 'existing', undefined], ['rule', 'introduced', ['src/ui/Summary.tsx:1']], ['cycle', 'existing', undefined],
    ]);
    const text = spawnSync(process.execPath, [bin, 'check'], { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } }).stdout;
    expect(text).toContain('error src/ui (Screens and user interaction.) depends on src/domain (Business rules.), which breaks the rule "UI goes through the application layer" (introduced)');
    expect(text).toContain('Fix the violations marked introduced, and in them only the imports the change added.');
    expect(json.advice).toMatch(/^Fix the violations marked introduced, and in them only the imports in introducedImports\./);
  });

  it('are marked by the MCP check_rules tool', async () => {
    changedShop();
    const project = await openProject(dir);
    const server = createServer(project, { changes: () => gitChanges(dir) });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    const r = await client.callTool({ name: 'check_rules', arguments: { onlyPath: 'src/ui' } });
    const { violations, advice } = JSON.parse((r.content as { text: string }[])[0]!.text);
    expect(advice).toBe('Fix the violations marked introduced, and in them only the imports in introducedImports. Everything else was '
      + 'there at the last commit: report it and leave it as it is unless the user asks, even when your change could fix it too.');
    const all = JSON.parse(((await client.callTool({ name: 'check_rules', arguments: {} })).content as { text: string }[])[0]!.text);
    expect(all.advice).toBe(advice);
    const scoped = JSON.parse(((await client.callTool({ name: 'check_rules', arguments: { onlyPath: 'src/domain/order.ts' } })).content as { text: string }[])[0]!.text);
    expect(scoped.advice).toBe('Every violation was there at the last commit: report them and leave them as they are unless the user asks, '
      + 'even when your change could fix them too.');
    expect(violations).toEqual([expect.objectContaining({
      origin: 'introduced',
      imports: ['src/ui/App.tsx:2 -> src/domain/pricing.ts', 'src/ui/Summary.tsx:1 -> src/domain/pricing.ts'],
      introducedImports: ['src/ui/Summary.tsx:1 -> src/domain/pricing.ts'],
    })]);
  });

  it('are marked by the edit hook', () => {
    changedShop();
    const event = { cwd: dir, tool_name: 'Edit', tool_input: { file_path: join(dir, 'src/domain/order.ts') } };
    const r = spawnSync(process.execPath, [bin, 'hook', '-C', dir], { input: JSON.stringify(event), encoding: 'utf8' });
    const reason: string = JSON.parse(r.stdout).reason;
    expect(reason).toContain('- [error, existing] src/domain (layer 4: Business rules.) depends on src/infra');
    expect(reason).toContain('- [warn, existing] dependency cycle');
    expect(reason).toContain('Every violation was there at the last commit: report them and leave them as they are unless the user asks');
  });

  it('are not marked without a commit to compare with', () => {
    changedShop(false);
    expect(gitChanges(dir)).toBeUndefined();
    const json = JSON.parse(spawnSync(process.execPath, [bin, 'check', '--json'], { cwd: dir, encoding: 'utf8' }).stdout);
    expect(json.violations.map((v: { origin?: string }) => v.origin)).toEqual([undefined, undefined, undefined]);
  });
});
