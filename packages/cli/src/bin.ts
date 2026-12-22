#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  buildDsm, checkImport, dependencies, describePassedOn, describeUnlisted, findConfigFile, findLookalikes, formatEdge, markOrigin, originAdvice, unlistedFolders, watchProject, type DsmCell, type DsmNode,
} from '@plumbline/core';
import { gitChanges } from './git.js';
import { openProject } from './index.js';
import { runHook } from './hook.js';
import { starterConfig, startingFolders } from './init.js';
import { bold, dim, printLookalike, printViolation, red, yellow } from './print.js';
import type { WatchOptions } from './watch.js';

const packageVersion = (): string => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const escapeAnnotation = (value: string) => value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const escapeProperty = (value: string) => escapeAnnotation(value).replaceAll(':', '%3A').replaceAll(',', '%2C');

const HELP = `plumbline: live dependency matrix and architecture guardrails

Usage: plumbline <command> [options]

Commands
  scan                    Summarise paths, dependencies and cycles (--json for the full matrix)
  check                   Check the code against architecture.yml; exits 1 on errors
  report                  Write an interactive HTML matrix (-o file, default plumbline-report.html)
  watch                   Keep the matrix live in the browser at http://127.0.0.1:<port>
  deps <target>           Who depends on a file or folder (--out: what it depends on)
  can-import <from> <to>  May <from> import <to>? Exits 1 if not (--names a,b: what the import names)
  init                    Write a starter architecture.yml from the current structure
  hook                    Read a Codex or Claude Code PostToolUse event from stdin and report violations
  mcp                     Run the MCP server on stdio (stays live while files change)

Options
  -C, --root <dir>        Project root (default: current folder)
  -c, --config <file>     Architecture file (default: architecture.yml in the root)
      --json              Machine-readable output
      --format <f>        check: text, json or github (annotations)
      --strict            check: warnings also fail
  -o, --output <file>     report: output path
  -p, --port <n>          watch: port (default 4173, or any free one if taken)
      --detach            watch: run in the background (one server per root, reused) and open the browser
      --open / --no-open  watch: open the page in the browser (default: only with --detach)
      --stop              watch: stop the background server for this root
      --out               deps: show outgoing dependencies
      --names <a,b>       can-import: names the import brings in, followed through re-exports
`;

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
      detach: { type: 'boolean' },
      open: { type: 'boolean' },
      'no-open': { type: 'boolean' },
      stop: { type: 'boolean' },
      names: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  const [command, ...args] = positionals;
  if (values.version) {
    console.log(packageVersion());
    return 0;
  }
  if (values.help || !command) {
    console.log(HELP);
    return command || values.help ? 0 : 1;
  }
  const root = resolve(values.root ?? '.');
  if (command === 'hook') return runHook(values.root, values.config);
  if (command === 'watch') {
    // Loaded per command, so `hook` (run on every agent edit) doesn't pay for the server, page and MCP code.
    const { stopWatch, watch, watchDetached } = await import('./watch.js');
    if (values.stop) return stopWatch(root);
    const options: WatchOptions = {
      root,
      configPath: values.config && resolve(values.config),
      port: Number(values.port ?? 4173),
      open: values['no-open'] ? false : values.open ?? Boolean(values.detach),
    };
    return values.detach ? watchDetached(options) : watch(options);
  }
  const project = await openProject(root, values.config);

  switch (command) {
    case 'scan': {
      const dsm = buildDsm(project);
      if (values.json) {
        console.log(JSON.stringify(dsm, null, 2));
        return 0;
      }
      const s = dsm.stats;
      console.log(`${bold(String(s.files))} files in ${bold(String(s.folders))} folders, ${s.dependencies} internal imports, ${s.externalImports} external`);
      const bySource = new Map<string, DsmCell[]>();
      for (const cell of dsm.cells) {
        let row = bySource.get(cell.from);
        if (!row) bySource.set(cell.from, row = []);
        row.push(cell);
      }
      function printNodes(nodes: DsmNode[], indent: string) {
        for (const node of nodes) {
          const deps = bySource.get(node.path) ?? [];
          const list = deps.map((c) => `${c.to}${dim(`(${c.weight})`)}`).join(', ');
          console.log(`${indent}${node.path}${node.kind === 'folder' ? '/' : ''}${node.cyclic ? yellow(' ↻') : ''}${list ? ` -> ${list}` : ''}`);
          printNodes(node.children, indent + '  ');
        }
      }
      printNodes(dsm.nodes, '  ');
      for (const c of dsm.cycles) console.log(yellow(`cycle: ${c.join(' <-> ')}`));
      return 0;
    }
    case 'check': {
      const dsm = buildDsm(project);
      const format = values.json ? 'json' : values.format ?? 'text';
      const changes = gitChanges(root);
      const violations = dsm.violations.map((v) => markOrigin(v, changes));
      const lookalikes = findLookalikes(project, changes);
      const unlisted = unlistedFolders(project.files.keys(), project.config);
      const warnings = dsm.stats.warnings + lookalikes.length + unlisted.length;
      const failed = dsm.stats.errors > 0 || (values.strict && warnings > 0);
      if (format === 'json') {
        const advice = originAdvice([...violations, ...lookalikes]);
        console.log(JSON.stringify({ stats: { ...dsm.stats, warnings }, ...(advice ? { advice } : {}), violations, lookalikes, unlisted, hints: dsm.hints }, null, 2));
      } else if (format === 'github') {
        for (const v of violations) {
          const level = v.severity === 'error' ? 'error' : 'warning';
          const e = v.edges[0];
          const where = e ? ` file=${escapeProperty(e.from)},line=${e.line}` : '';
          const avoid = v.avoid.length ? ` Not a fix: ${v.avoid.join('; ')}.` : '';
          console.log(`::${level}${where},title=Plumbline ${v.kind}::${escapeAnnotation(`${v.message}${v.reason ? ` (${v.reason})` : ''}. Fix: ${v.fix}${avoid}`)}`);
        }
        for (const l of lookalikes) {
          const e = l.edges[0]!;
          console.log(`::warning file=${escapeProperty(e.from)},line=${e.line},title=Plumbline look-alike::${escapeAnnotation(`${l.message}. Fix: ${l.fix}`)}`);
        }
        for (const folder of unlisted) console.log(`::warning title=Plumbline unlisted folder::${escapeAnnotation(describeUnlisted(folder))}`);
        for (const hint of dsm.hints) console.log(`::notice title=Plumbline rule::${escapeAnnotation(hint)}`);
      } else {
        if (!project.config.path) console.log(dim('No architecture.yml found: only cycles are checked. Run `plumbline init` to create one.'));
        for (const v of violations) printViolation(v);
        for (const l of lookalikes) printLookalike(l);
        for (const folder of unlisted) console.log(`${yellow('warning')} ${describeUnlisted(folder)}`);
        for (const hint of dsm.hints) console.log(dim(`hint: ${hint}`));
        const errors = dsm.stats.errors;
        console.log(errors || warnings ? `\n${errors} error(s), ${warnings} warning(s) in ${dsm.stats.files} files` : `No violations in ${dsm.stats.files} files.`);
        const advice = originAdvice([...violations, ...lookalikes]);
        if (advice) console.log(advice.replace('the imports in introducedImports', 'the imports the change added'));
      }
      return failed ? 1 : 0;
    }
    case 'report': {
      const out = resolve(values.output ?? 'plumbline-report.html');
      const { renderHtml } = await import('@plumbline/viz');
      writeFileSync(out, renderHtml(buildDsm(project)));
      console.log(`Wrote ${out}`);
      return 0;
    }
    case 'deps': {
      const target = args[0];
      if (!target) throw new Error('deps needs a file or folder path');
      const r = dependencies(project, target, values.out ? 'out' : 'in');
      if (!r) {
        console.error(`No scanned file or folder at "${target}".`);
        return 1;
      }
      if (values.json) {
        console.log(JSON.stringify(r, null, 2));
        return 0;
      }
      console.log(`${values.out ? 'Dependencies of' : 'Dependents of'} ${r.kind} ${bold(r.target)}:`);
      if (!r.paths.length) console.log(dim('  none'));
      for (const m of r.paths) {
        console.log(`  ${m.path} ${dim(`(${m.imports.length})`)}`);
        for (const e of m.imports.slice(0, 10)) console.log(`    ${dim(formatEdge(e))}`);
      }
      return 0;
    }
    case 'can-import': {
      const [from, to] = args;
      if (!from || !to) throw new Error('can-import needs <from> and <to>');
      const names = values.names?.split(',').map((n) => n.trim()).filter(Boolean);
      const r = checkImport(project, from, to, undefined, names);
      if (values.json) console.log(JSON.stringify(r, null, 2));
      else {
        console.log(r.allowed ? `yes: ${r.from} may depend on ${r.to}` : red(`no: ${r.from} must not depend on ${r.to}`));
        for (const v of r.violations) printViolation(v);
        if (r.wouldCreateCycle) console.log(yellow(`creates a cycle: ${r.wouldCreateCycle.join(' -> ')}`));
        const passedOn = describePassedOn(r);
        if (passedOn) console.log(yellow(`but: ${passedOn}`));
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
      // One layer gives all starting folders equal priority for topological ordering.
      await project.setConfig({ ...project.config, layers: [startingFolders(project)] });
      writeFileSync(path, starterConfig(project));
      console.log(`Wrote ${path}. Replace each TODO with what belongs in that path, edit the layers to match the architecture you intend, then run \`plumbline check\`.`);
      return 0;
    }
    case 'mcp': {
      // stdout belongs to the MCP protocol: log to stderr only.
      const { serveStdio } = await import('@plumbline/mcp');
      const watcher = watchProject(project, { onUpdate() {}, onError: (e) => console.error(e) });
      const { closed } = await serveStdio(project, { refresh: () => watcher.flush(), changes: () => gitChanges(root), version: packageVersion() });
      console.error(`plumbline MCP server ready for ${root} (${project.files.size} files)`);
      await closed;
      watcher.close();
      return 0;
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
