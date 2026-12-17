import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The PostToolUse hook, run as Claude Code runs it: the event as JSON on stdin, CLAUDE_PROJECT_DIR set.
const hook = join(import.meta.dirname, 'plumbline-check.mjs');
const repo = join(import.meta.dirname, '../..');
let project = '';

beforeAll(() => {
  // A project with the deliberate violations of the TypeScript example in a subfolder, and no architecture.yml at its top.
  project = mkdtempSync(join(tmpdir(), 'plumbline-hook-'));
  cpSync(join(repo, 'examples/ts-shop'), join(project, 'shop'), { recursive: true });
  writeFileSync(join(project, 'loose.ts'), "import './shop/src/infra/db';\n");
});
afterAll(() => rmSync(project, { recursive: true, force: true }));

function run(filePath: string): { decision: string; reason: string } | null {
  const input = JSON.stringify({ cwd: project, tool_name: 'Edit', tool_input: { file_path: filePath } });
  const out = execFileSync(process.execPath, [hook], { input, env: { ...process.env, CLAUDE_PROJECT_DIR: project } }).toString();
  return out.trim() ? JSON.parse(out) : null;
}

describe('plumbline-check hook', () => {
  it('reports the violations caused by imports in the edited file, from the nearest architecture.yml', () => {
    const r = run(join(project, 'shop/src/ui/App.tsx'));
    expect(r?.decision).toBe('block');
    expect(r?.reason).toContain('src/ui/App.tsx has imports that break shop/architecture.yml');
    expect(r?.reason).toContain('src/ui/App.tsx:2 imports \'@/domain/pricing\'');
    expect(r?.reason).toContain('Screens must not reach'); // the rule's reason
    expect(r?.reason).not.toContain('layer 4'); // domain → infra is another file's import
  });

  it('accepts a path relative to the working folder', () => {
    expect(run('shop/src/infra/db.ts')?.reason).toContain('dependency cycle between src/domain, src/infra');
  });

  it('stays silent for a clean file, a file that is not source code, and a file outside any architecture', () => {
    expect(run(join(project, 'shop/src/app/checkout.ts'))).toBeNull();
    expect(run(join(project, 'shop/architecture.yml'))).toBeNull();
    expect(run(join(project, 'loose.ts'))).toBeNull();
  });
});
