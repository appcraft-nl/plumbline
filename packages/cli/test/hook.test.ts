import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const bin = join(import.meta.dirname, '../dist/bin.js');
const repo = join(import.meta.dirname, '../../..');
let project = '';

beforeAll(() => {
  project = mkdtempSync(join(tmpdir(), 'plumbline-hook-'));
  mkdirSync(join(project, '.git'));
  cpSync(join(repo, 'examples/ts-shop'), join(project, 'shop'), { recursive: true });
  cpSync(join(repo, 'examples/ts-shop'), join(project, 'alternate'), { recursive: true });
  renameSync(join(project, 'alternate/architecture.yml'), join(project, 'alternate/plumbline.yaml'));
  writeFileSync(join(project, 'loose.ts'), "import './shop/src/infra/db';\n");
});
afterAll(() => rmSync(project, { recursive: true, force: true }));

function run(event: unknown, claude = false, ...args: string[]): { decision: string; reason: string } | null {
  const env = { ...process.env };
  delete env.CLAUDE_PROJECT_DIR;
  if (claude) env.CLAUDE_PROJECT_DIR = project;
  const result = spawnSync(process.execPath, [bin, 'hook', ...args], { input: JSON.stringify(event), env, encoding: 'utf8' });
  expect(result.status, result.stderr).toBe(0);
  return result.stdout.trim() ? JSON.parse(result.stdout) : null;
}

function claudeEdit(filePath: string) {
  return run({ cwd: project, tool_name: 'Edit', tool_input: { file_path: filePath } }, true);
}

function codexPatch(patch: string, cwd = project, ...args: string[]) {
  return run({ cwd, hook_event_name: 'PostToolUse', tool_name: 'apply_patch', tool_input: { command: `*** Begin Patch\n${patch}\n*** End Patch` } }, false, ...args);
}

describe('plumbline hook', () => {
  it('reports the edited Claude file’s violations from its nearest configuration', () => {
    const r = claudeEdit(join(project, 'shop/src/ui/App.tsx'));
    expect(r?.decision).toBe('block');
    expect(r?.reason).toContain('src/ui/App.tsx has imports that break shop/architecture.yml');
    expect(r?.reason).toContain("src/ui/App.tsx:2 imports '@/domain/pricing'");
    expect(r?.reason).toContain('Screens must not reach');
    expect(r?.reason).not.toContain('layer 4');
  });

  it('accepts a path relative to the Claude working folder', () => {
    expect(claudeEdit('shop/src/infra/db.ts')?.reason).toContain('dependency cycle between src/domain, src/infra');
  });

  it('stays silent for a clean file, non-source file, or source outside a configuration', () => {
    expect(claudeEdit('shop/src/app/checkout.ts')).toBeNull();
    expect(claudeEdit('shop/architecture.yml')).toBeNull();
    expect(claudeEdit('loose.ts')).toBeNull();
  });

  it('checks each source file from a multi-file Codex patch and scopes feedback to those files', () => {
    const r = codexPatch('*** Update File: shop/src/ui/App.tsx\n*** Update File: shop/src/infra/db.ts');
    expect(r?.decision).toBe('block');
    expect(r?.reason).toContain('src/ui/App.tsx:2');
    expect(r?.reason).toContain('src/infra/db.ts:1');
    expect(r?.reason).not.toContain('src/domain/order.ts:3');
  });

  it('handles Codex additions and move destinations relative to a nested working directory', () => {
    const r = codexPatch('*** Add File: ui/App.tsx\n*** Update File: old.ts\n*** Move to: infra/db.ts', join(project, 'shop/src'));
    expect(r?.reason).toContain('src/ui/App.tsx:2');
    expect(r?.reason).toContain('src/infra/db.ts:1');
  });

  it('uses alternate architecture filenames and supports an explicit project root', () => {
    expect(codexPatch('*** Update File: alternate/src/ui/App.tsx')?.reason).toContain('alternate/plumbline.yaml');
    expect(codexPatch('*** Update File: ../shop/src/ui/App.tsx', join(project, 'alternate'), '-C', join(project, 'alternate'))).toBeNull();
    expect(codexPatch('*** Update File: src/ui/App.tsx', join(project, 'shop'), '-C', join(project, 'shop'), '-c', join(project, 'alternate/plumbline.yaml'))?.reason).toContain('../alternate/plumbline.yaml');
  });

  it('ignores unrelated tools and patches without changed source files', () => {
    expect(codexPatch('*** Update File: shop/src/app/checkout.ts\n*** Delete File: shop/src/ui/App.tsx')).toBeNull();
    expect(run({ cwd: project, tool_name: 'Bash', tool_input: { command: '*** Update File: shop/src/ui/App.tsx' } })).toBeNull();
  });
});
