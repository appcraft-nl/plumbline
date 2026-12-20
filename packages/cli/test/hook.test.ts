import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bin, example, tempDir } from './helpers.js';

let project = '';

beforeAll(() => {
  project = tempDir('hook');
  mkdirSync(join(project, '.git'));
  cpSync(example('ts-shop'), join(project, 'shop'), { recursive: true });
  cpSync(example('ts-shop'), join(project, 'alternate'), { recursive: true });
  renameSync(join(project, 'alternate/architecture.yml'), join(project, 'alternate/plumbline.yaml'));
  writeFileSync(join(project, 'loose.ts'), "import './shop/src/infra/db';\n");
  cpSync(example('ts-shop'), join(project, 'reexport'), { recursive: true });
  writeFileSync(join(project, 'reexport/src/app/checkout.ts'), "export { formatPrice } from '../domain/pricing';\nexport const checkout = (id: string) => id;\n");
  writeFileSync(join(project, 'reexport/src/ui/App.tsx'), "import { checkout, formatPrice } from '../app/checkout';\nexport const App = () => checkout(formatPrice(1));\n");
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
    expect(r?.reason).toContain('Fix: src/ui uses `formatPrice` from src/domain/pricing.ts: call it from code in src/app that does what src/ui needs, '
      + 'or move it to src/ui if only src/ui needs it.');
    expect(r?.reason).toContain('Not a fix: re-exporting `formatPrice` from src/app: Plumbline follows re-exports; copying `formatPrice`');
    expect(r?.reason).not.toContain('layer 4');
  });

  it('reports an import that goes through the edited file to the file that re-exports it', () => {
    const r = claudeEdit(join(project, 'reexport/src/app/checkout.ts'));
    expect(r?.reason).toContain('src/app/checkout.ts passes on imports that break reexport/architecture.yml');
    expect(r?.reason).toContain("src/ui/App.tsx:1 imports '../app/checkout' -> src/app/checkout.ts -> src/domain/pricing.ts");
    expect(r?.reason).toContain('src/app/checkout.ts only passes it on');
  });

  it('accepts a path relative to the Claude working folder', () => {
    const reason = claudeEdit('shop/src/infra/db.ts')?.reason;
    expect(reason).toContain('dependency cycle between src/domain (Business rules.), src/infra/db.ts (Storage.), caused by the layer violation src/domain → src/infra/db.ts');
    expect(reason).toContain('Keep the cycle\'s other imports: src/infra/db.ts → src/domain (`Order` from src/domain/order.ts) is allowed.');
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
