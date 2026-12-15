#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildDsm, checkImport, dependencies, findConfigFile, watchProject, type Violation } from '@plumbline/core';
import { serveStdio } from '@plumbline/mcp';
import { renderHtml } from '@plumbline/viz';
import { openProject } from './index.js';
import { pickModuleDepth, starterConfig } from './init.js';

const HELP = `plumbline: live dependency matrix and architecture guardrails

Usage: plumbline <command> [options]

Commands
  scan                    Summarise modules, dependencies and cycles (--json for the full matrix)
  check                   Check the code against architecture.yml; exits 1 on errors
  report                  Write an interactive HTML matrix (-o file, default plumbline-report.html)
  watch                   Keep the matrix live; serves the report at http://localhost:<port>
  deps <target>           Who depends on a file, folder or module (--out: what it depends on)
  can-import <from> <to>  May <from> import <to>? Exits 1 if not
  init                    Write a starter architecture.yml from the current structure
  mcp                     Run the MCP server on stdio (stays live while files change)

Options
  -C, --root <dir>        Project root (default: current folder)
  -c, --config <file>     Architecture file (default: architecture.yml in the root)
      --json              Machine-readable output
      --format <f>        check: text, json or github (annotations)
      --strict            check: warnings also fail
  -o, --output <file>     report: output path
  -p, --port <n>          watch: port (default 4173)
      --out               deps: show outgoing dependencies
`;

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: number) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const red = paint(31);
const yellow = paint(33);
const dim = paint(2);
const bold = paint(1);

function printViolation(v: Violation, out: (s: string) => void = console.log) {
  const tag = v.severity === 'error' ? red('error') : yellow('warn ');
  out(`${tag} ${v.message}`);
  if (v.reason) out(`      ${dim(v.reason)}`);
  for (const e of v.edges.slice(0, 5)) out(`      ${dim(`${e.from}:${e.line} -> ${e.to}`)}`);
  if (v.edges.length > 5) out(`      ${dim(`...and ${v.edges.length - 5} more`)}`);
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      root: { type: 'string', short: 'C' },
      config: { type: 'string', short: 'c' },
      json: { type: 'boolean' },
      format: { type: 'string' },
      strict: { type: 'boolean' },
      output: { type: 'string', short: 'o' },
      port: { type: 'string', short: 'p' },
      out: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  const [command, ...args] = positionals;
  if (values.version) {
    console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    return 0;
  }
  if (values.help || !command) {
    console.log(HELP);
    return command || values.help ? 0 : 1;
  }
  const root = resolve(values.root ?? '.');
  const project = await openProject(root, values.config);

  switch (command) {
    case 'scan': {
      const dsm = buildDsm(project);
      if (values.json) {
        console.log(JSON.stringify(dsm, null, 2));
        return 0;
      }
      const s = dsm.stats;
      console.log(`${bold(String(s.files))} files in ${bold(String(s.modules))} modules, ${s.dependencies} internal imports, ${s.externalImports} external`);
      for (const [i, m] of dsm.modules.entries()) {
        const deps = dsm.cells.filter((c) => c.row === i).sort((a, b) => a.col - b.col);
        const list = deps.map((c) => `${dsm.modules[c.col]!.name}${dim(`(${c.weight})`)}`).join(', ');
        console.log(`  ${m.name} ${dim(`${m.files} files`)}${list ? ` -> ${list}` : ''}`);
      }
      for (const c of dsm.cycles) console.log(yellow(`cycle: ${c.join(' <-> ')}`));
      return 0;
    }
    case 'check': {
      const dsm = buildDsm(project);
      const format = values.json ? 'json' : values.format ?? 'text';
      const failing = dsm.violations.filter((v) => v.severity === 'error' || values.strict);
      if (format === 'json') {
        console.log(JSON.stringify({ stats: dsm.stats, violations: dsm.violations }, null, 2));
      } else if (format === 'github') {
        for (const v of dsm.violations) {
          const level = v.severity === 'error' ? 'error' : 'warning';
          const e = v.edges[0];
          const where = e ? ` file=${e.from},line=${e.line}` : '';
          console.log(`::${level}${where},title=Plumbline ${v.kind}::${v.message}${v.reason ? ` (${v.reason})` : ''}`);
        }
      } else {
        if (!project.config.path) console.log(dim('No architecture.yml found: only cycles are checked. Run `plumbline init` to create one.'));
        for (const v of dsm.violations) printViolation(v);
        const { errors, warnings } = dsm.stats;
        console.log(errors || warnings ? `\n${errors} error(s), ${warnings} warning(s) in ${dsm.stats.files} files` : `No violations in ${dsm.stats.files} files across ${dsm.stats.modules} modules.`);
      }
      return failing.length ? 1 : 0;
    }
    case 'report': {
      const out = resolve(values.output ?? 'plumbline-report.html');
      writeFileSync(out, renderHtml(buildDsm(project)));
      console.log(`Wrote ${out}`);
      return 0;
    }
    case 'deps': {
      const target = args[0];
      if (!target) throw new Error('deps needs a target: a file, folder or module');
      const r = dependencies(project, target, values.out ? 'out' : 'in');
      if (!r) {
        console.error(`No file or module named "${target}".`);
        return 1;
      }
      if (values.json) {
        console.log(JSON.stringify(r, null, 2));
        return 0;
      }
      console.log(`${values.out ? 'Dependencies of' : 'Dependents of'} ${r.kind} ${bold(r.target)}:`);
      if (!r.modules.length) console.log(dim('  none'));
      for (const m of r.modules) {
        console.log(`  ${m.module} ${dim(`(${m.imports.length})`)}`);
        for (const e of m.imports.slice(0, 10)) console.log(`    ${dim(`${e.from}:${e.line} -> ${e.to}`)}`);
      }
      return 0;
    }
    case 'can-import': {
      const [from, to] = args;
      if (!from || !to) throw new Error('can-import needs <from> and <to>');
      const r = checkImport(project, from, to);
      if (values.json) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(r.allowed ? `yes: ${r.fromModule} may depend on ${r.toModule}` : red(`no: ${r.fromModule} must not depend on ${r.toModule}`));
        for (const v of r.violations) printViolation(v);
        if (r.wouldCreateCycle) console.log(yellow(`creates a cycle: ${r.wouldCreateCycle.join(' -> ')}`));
      }
      return r.allowed ? 0 : 1;
    }
    case 'init': {
      const existing = findConfigFile(root);
      if (existing) {
        console.error(`${existing} already exists.`);
        return 1;
      }
      const path = join(root, 'architecture.yml');
      const depth = pickModuleDepth(project);
      await project.setConfig({ ...project.config, moduleDepth: depth });
      writeFileSync(path, starterConfig(buildDsm(project), depth));
      console.log(`Wrote ${path}. Edit the layers to match the architecture you intend, then run \`plumbline check\`.`);
      return 0;
    }
    case 'watch': {
      const port = Number(values.port ?? 4173);
      let dsm = buildDsm(project);
      let known = new Set(dsm.violations.map((v) => v.message));
      const server = createServer((req, res) => {
        if (req.url?.startsWith('/dsm.json')) {
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(JSON.stringify(dsm));
        } else {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(renderHtml(dsm, { liveUrl: '/dsm.json' }));
        }
      });
      server.listen(port, '127.0.0.1');
      console.log(`Watching ${root}: ${dsm.stats.files} files, ${dsm.stats.modules} modules, ${dsm.stats.errors} errors.`);
      console.log(`Live matrix at http://localhost:${port}`);
      watchProject(project, {
        onUpdate(r) {
          dsm = buildDsm(project);
          const now = new Set(dsm.violations.map((v) => v.message));
          const changed = [...r.parsed, ...r.removed];
          console.log(dim(`${new Date().toLocaleTimeString()} updated ${changed.length} file(s) in ${r.ms.toFixed(0)} ms${r.configChanged ? ' (config reloaded)' : ''}`));
          for (const v of dsm.violations) if (!known.has(v.message)) printViolation(v);
          for (const m of known) if (!now.has(m)) console.log(`${paint(32)('fixed')} ${m}`);
          known = now;
        },
        onError(e) {
          console.error(red(String(e)));
        },
      });
      return new Promise<number>(() => {});
    }
    case 'mcp': {
      // stdout belongs to the MCP protocol: log to stderr only.
      const watcher = watchProject(project, { onUpdate() {}, onError: (e) => console.error(e) });
      await serveStdio(project, { refresh: () => watcher.flush() });
      console.error(`plumbline MCP server ready for ${root} (${project.files.size} files)`);
      return new Promise<number>(() => {});
    }
    default:
      console.error(`Unknown command "${command}".\n`);
      console.log(HELP);
      return 1;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    console.error(red(err instanceof Error ? err.message : String(err)));
    process.exit(2);
  },
);
