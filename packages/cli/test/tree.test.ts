import { spawnSync } from 'node:child_process';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildDsm, buildModuleGraph, checkGraph, dependencies, formatEdge, FORMAT_VERSION, parseConfig, SCHEMA_URL } from '@plumbline/core';
import { openProject } from '../src/index.js';
import { bin, tempDir, writeProjectFiles } from './helpers.js';

const roots: string[] = [];
const cli = (root: string, ...args: string[]) => spawnSync(process.execPath, [bin, '-C', root, ...args], { encoding: 'utf8' });
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

async function fixture(files: Record<string, string>) {
  const root = tempDir('tree');
  roots.push(root);
  writeProjectFiles(root, files);
  return openProject(root);
}

it('prints CLI help and exits successfully', () => {
  const help = cli(import.meta.dirname, '--help');
  expect(help.status, help.stderr).toBe(0);
  expect(help.stdout).toContain('Usage: plumbline <command> [options]');
});

describe('scan defaults', () => {
  it('skips each language’s test files in scans and incremental updates', async () => {
    const skipped = ['demo.test.ts', 'demo.spec.js', 'test/helpers.ts', 'tests/helpers.py', 'main_test.go', 'test_main.py'];
    const project = await fixture({
      'main.ts': '', 'main.go': 'package main', 'main.py': '',
      ...Object.fromEntries(skipped.map((path) => [path, ''])),
    });
    expect([...project.files.keys()]).toEqual(['main.go', 'main.py', 'main.ts']);
    expect((await project.update(skipped)).parsed).toEqual([]);
  });

  it('warns about a source folder in no layer, and fails on it with --strict', async () => {
    const layers = 'layers: [{path: src/ui, responsibility: Screens.}]\n';
    const project = await fixture({ 'architecture.yml': layers, 'src/ui/a.ts': '', 'src/new/b.ts': '' });
    const message = 'src/new is in no layer, so its dependencies are not checked: add it to "layers" with its responsibility, or to "exclude"';
    const text = cli(project.root, 'check');
    expect(text.status).toBe(0);
    expect(text.stdout).toContain(`warning ${message}`);
    expect(text.stdout).toContain('0 error(s), 1 warning(s)');
    expect(JSON.parse(cli(project.root, 'check', '--json').stdout)).toMatchObject({ unlisted: ['src/new'], stats: { errors: 0, warnings: 1 } });
    expect(cli(project.root, 'check', '--format', 'github').stdout).toContain(`::warning title=Plumbline unlisted folder::${message}`);
    expect(cli(project.root, 'check', '--strict').status).toBe(1);
    writeProjectFiles(project.root, { 'architecture.yml': `${layers}exclude: src/new\n` });
    expect(cli(project.root, 'check', '--strict').status).toBe(0);
  });

  it('hints at redundant rules even without an offending import', async () => {
    const project = await fixture({
      'architecture.yml': 'layers: [{path: ui, responsibility: Screens.}, {path: domain, responsibility: Business rules.}]\nrules:\n  - name: domain is independent\n    from: domain\n    deny: ui\n  - from: ui\n    deny: domain\n',
      'ui/index.ts': '', 'domain/index.ts': '',
    });
    const dsm = buildDsm(project);
    expect(dsm.hints).toEqual([expect.stringContaining('domain is independent')]);
    expect(dsm.violations).toEqual([]);
    const check = cli(project.root, 'check', '--json');
    expect(check.status, check.stderr).toBe(0);
    expect(JSON.parse(check.stdout).hints).toEqual(dsm.hints);
    expect(cli(project.root, 'check', '--format', 'github').stdout).toContain('::notice title=Plumbline rule::');
  });

  it('prints how to fix each violation in every check format', async () => {
    const project = await fixture({
      'architecture.yml': 'layers: [{path: ui, responsibility: Screens.}, {path: domain, responsibility: Business rules.}]\n',
      'ui/index.ts': '', 'domain/index.ts': "import '../ui/index';\n",
    });
    const fix = 'Keep domain independent of ui. Move ui/index.ts into domain: only domain uses it, it does no I/O, and its file '
      + 'imports nothing else from ui.';
    const text = cli(project.root, 'check');
    expect(text.status).toBe(1);
    expect(text.stdout).toContain(`fix: ${fix}`);
    expect(JSON.parse(cli(project.root, 'check', '--json').stdout).violations[0]).toMatchObject({ technique: 'move', confidence: 'high' });
    expect(JSON.parse(cli(project.root, 'check', '--json').stdout).violations[0].fix).toContain(fix);
    expect(cli(project.root, 'check', '--format', 'github').stdout).toContain(`Fix: ${fix}`);
    const avoid = 'changing architecture.yml to allow the dependency, unless the user asks';
    expect(text.stdout).toMatch(new RegExp(`not a fix: moving code that does I/O .*; re-exporting it from another path: .*; ${avoid};`));
    expect(JSON.parse(cli(project.root, 'check', '--json').stdout).violations[0].avoid).toContain(avoid);
    expect(cli(project.root, 'check', '--format', 'github').stdout).toContain(`re-exporting it from another path: Plumbline follows re-exports; copying it`);
  });
});

describe('folder tree', () => {
  it('aggregates dependencies at their shared parent and marks sibling cycles', async () => {
    const project = await fixture({
      'architecture.yml': 'layers: [{path: src/ui, responsibility: Screens.}, {path: src/domain, responsibility: Business rules.}]\n',
      'src/domain/a.ts': "import './b';\nimport '../ui/screen';\n",
      'src/domain/b.ts': "import './a';\nimport '../ui/screen';\n",
      'src/ui/screen.ts': "import '../domain/b';\n",
      'z/view.ts': "import '../src/ui/screen';\n",
      'entry.ts': "import './z/view';\n",
    });
    const dsm = buildDsm(project);
    expect(dsm.nodes.map((n) => n.path)).toEqual(['src', 'entry.ts', 'z']);
    expect(dsm.nodes[0]?.children.map((n) => n.path)).toEqual(['src/ui', 'src/domain']);
    expect(dsm.cells).toHaveLength(6);
    expect(dsm.cells).toContainEqual(expect.objectContaining({
      from: 'src/domain', to: 'src/ui', weight: 2, violation: 'error', cyclic: true,
    }));
    expect(dsm.cells).toContainEqual(expect.objectContaining({
      from: 'src/domain/a.ts', to: 'src/domain/b.ts', weight: 1, cyclic: true,
    }));
    expect(dsm.violations.map((v) => v.from)).toEqual(['src/domain', 'src/domain']);
    expect(dependencies(project, 'src', 'in')).toMatchObject({
      target: 'src', kind: 'folder', paths: [{ path: 'z/view.ts' }],
    });
    expect(dependencies(project, 'src/missing.ts', 'out')).toBeUndefined();
    const scan = cli(project.root, 'scan', '--json');
    expect(scan.status, scan.stderr).toBe(0);
    expect(JSON.parse(scan.stdout).nodes).toEqual(dsm.nodes);
    const result = cli(project.root, 'deps', 'src', '--json');
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual(dependencies(project, 'src', 'in'));
    const check = cli(project.root, 'can-import', 'src/domain/new.ts', 'src/ui/screen.ts', '--json');
    expect(check.status).toBe(1);
    expect(JSON.parse(check.stdout)).toMatchObject({
      from: 'src/domain/new.ts', to: 'src/ui/screen.ts', allowed: false,
    });
  });

  it('without layers, breaks a cycle at the dependency with the fewest imports', async () => {
    const project = await fixture({
      'src/a/x.ts': "import '../b/y';\nimport '../b/z';\n",
      'src/b/y.ts': "import '../a/x';\n",
      'src/b/z.ts': '',
    });
    const [cycle, ...rest] = checkGraph(buildModuleGraph(project), project.config);
    expect(rest).toEqual([]);
    expect(cycle).toMatchObject({
      kind: 'cycle', loop: ['src/b', 'src/a', 'src/b'],
      message: 'dependency cycle between src/a, src/b; remove src/b → src/a to break it',
    });
    expect(cycle?.breakAt?.map((b) => b.edges.map(formatEdge))).toEqual([['src/b/y.ts:1 -> src/a/x.ts']]);
    expect(cycle?.causedBy).toBeUndefined(); // no layer or rule breaks there
    expect(cycle?.fix).toMatch(/^Remove src\/b → src\/a\. /);
    const dsm = buildDsm(project);
    expect(dsm.cells.find((c) => c.from === 'src/b')).toMatchObject({ breaksCycle: true, loop: ['src/b', 'src/a', 'src/b'] });
    const kept = dsm.cells.find((c) => c.from === 'src/a');
    expect(kept).toMatchObject({ cyclic: true, loop: ['src/a', 'src/b', 'src/a'] });
    expect(kept?.breaksCycle).toBeUndefined();
  });

  it('initializes layers with scanned folder paths in dependency order', async () => {
    const project = await fixture({ 'src/z/a.ts': "import '../a/b';\n", 'src/a/b.ts': '', 'src/c/c.ts': '' });
    const init = cli(project.root, 'init');
    expect(init.status, init.stderr).toBe(0);
    const text = readFileSync(join(project.root, 'architecture.yml'), 'utf8');
    expect(text.split('\n')[0]).toBe(`# yaml-language-server: $schema=${SCHEMA_URL}`);
    expect(text).toContain(`\nversion: ${FORMAT_VERSION}\n`);
    const architecture = parseConfig(text);
    expect(architecture.layers.flat()).toEqual(['src/c', 'src/z', 'src/a']);
    expect(text).toContain('\nlayers:\n  - path: "src/c"\n    responsibility: "TODO: describe what belongs here"\n');
    expect(architecture.exclude).toEqual([]);
    expect(architecture.cycles).toBe('warn');
  });
});
