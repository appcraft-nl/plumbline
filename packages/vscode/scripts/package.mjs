// Builds the VSIX (run `pnpm build` first). The extension ships unbundled: the language plugins find their grammars and
// queries next to their own files (createRequire(import.meta.url)), and the MCP server runs the CLI's bin.js, so the
// VSIX keeps the packages' layout. `pnpm deploy` stages it with its production dependencies as real files in a flat
// node_modules, which `vsce` lists through npm; .vscodeignore drops what never runs (native bindings, C sources, maps).
// Should the size or file count ever call for a bundle, build it with Vite 8, not esbuild: Rolldown tree-shakes deeper
// (zod's unused v3 API, the MCP SDK's HTTP transport), and Vite is already the toolchain's (Vitest, the web stack).
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(dirname(fileURLToPath(import.meta.url)));
const repo = join(here, '../..');
const stage = join(here, 'build/stage');
const { name, version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
const out = process.argv[2] !== undefined ? resolve(process.argv[2]) : join(here, 'build', `${name}-${version}.vsix`);
const vsce = join(dirname(createRequire(import.meta.url).resolve('@vscode/vsce/package.json')), 'vsce');

rmSync(stage, { recursive: true, force: true });
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });
run('pnpm', ['--filter', name, 'deploy', '--prod', '--legacy', '--config.node-linker=hoisted', '--ignore-scripts', stage], repo);
pinWorkspaceVersions();
// --no-pnpm: vsce would find the repo's pnpm workspace above the stage and package the workspace's own node_modules.
run(process.execPath, [vsce, 'package', '--no-pnpm', '--ignoreFile', join(here, '.vscodeignore'), '--out', out], stage);
console.log(out);

// The staged workspace packages still name each other as `workspace:*`, which `npm list` rejects: pin the versions
// they were staged at, as `pnpm pack` would. Also drops `files` from the extension's own manifest.
function pinWorkspaceVersions() {
  const modules = join(stage, 'node_modules');
  const workspace = ['plumbline', ...readdirSync(join(modules, '@plumbline')).map((d) => `@plumbline/${d}`)];
  const manifest = (dir) => join(dir, 'package.json');
  const versions = new Map(workspace.map((pkg) => [pkg, JSON.parse(readFileSync(manifest(join(modules, pkg)), 'utf8')).version]));
  for (const dir of [stage, ...workspace.map((pkg) => join(modules, pkg))]) {
    const pkg = JSON.parse(readFileSync(manifest(dir), 'utf8'));
    if (dir === stage) delete pkg.files; // deploy copies by it; vsce goes by .vscodeignore and refuses both
    for (const field of ['dependencies', 'devDependencies']) {
      for (const [dep, range] of Object.entries(pkg[field] ?? {})) {
        if (!String(range).startsWith('workspace:')) continue;
        if (field === 'devDependencies') delete pkg[field][dep];
        else pkg[field][dep] = versions.get(dep) ?? fail(`${dep} was not staged`);
      }
    }
    // Staged files are hard links to the workspace's own: unlink first, so the workspace package.json stays as it is.
    rmSync(manifest(dir));
    writeFileSync(manifest(dir), JSON.stringify(pkg, null, 2) + '\n');
  }
}

function fail(message) { throw new Error(message); }
