// Installs the packaged VSIX (scripts/package.mjs) into a VS Code of its own, opens examples/ts-shop, and checks that the
// extension scanned it as the CLI does (test-vsix/run.cjs). Proves that the VSIX carries everything the scan loads.
// VS Code: $VSCODE_EXECUTABLE, else the lowest version package.json supports, downloaded once into .vscode-test.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDsm } from '@plumbline/core';
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from '@vscode/test-electron';
import { openProject } from 'plumbline';
import { importProblems } from '../dist/problems.js';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
const vsix = process.argv[2] ?? join(here, 'build', `${manifest.name}-${manifest.version}.vsix`);
const workspace = join(here, '../../examples/ts-shop');

const { stats, violations } = buildDsm(await openProject(workspace));
const expected = [{ root: workspace, files: stats.files, errors: stats.errors, warnings: stats.warnings }];
const problems = importProblems(violations).map((p) => ({
  file: join(workspace, p.file), line: p.line, severity: p.severity, message: p.message, related: [join(workspace, p.target)],
}));

const vscodeExecutablePath = process.env.VSCODE_EXECUTABLE ?? await downloadAndUnzipVSCode(manifest.engines.vscode.replace(/^\^/, ''));
const dir = mkdtempSync(join(tmpdir(), 'plumbline-vsix-'));
const profile = ['--extensions-dir', join(dir, 'extensions'), '--user-data-dir', join(dir, 'user')];
try {
  // reuseMachineInstall: leave out test-electron's own profile dirs, as `profile` gives ours.
  const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath, { reuseMachineInstall: true });
  execFileSync(cli, [...cliArgs, ...profile, '--install-extension', vsix], { stdio: 'inherit' });
  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: join(here, 'test-vsix'),
    extensionTestsPath: join(here, 'test-vsix/run.cjs'),
    // PLUMBLINE_PAUSE_MS keeps the window open after the checks, to look at it.
    extensionTestsEnv: { PLUMBLINE_EXPECT: JSON.stringify(expected), PLUMBLINE_PROBLEMS: JSON.stringify(problems), PLUMBLINE_PAUSE_MS: process.env.PLUMBLINE_PAUSE_MS ?? '' },
    launchArgs: [workspace, ...profile, '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes'],
  });
  console.log(`VSIX ok: ${stats.files} files in ${workspace}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
