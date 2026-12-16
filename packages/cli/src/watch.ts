// `plumbline watch`: the live matrix. In the foreground it serves the page and prints violations as they come and go;
// with --detach the same command runs as a background server (one per project root, reused) and this one returns.
// A background server restarts itself after a rebuild of Plumbline, and open pages reload.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDsm, watchProject, type Project, type Violation } from '@plumbline/core';
import { renderHtml } from '@plumbline/viz';
import { filesHash, launch, LIVE_CLIENT, openInBrowser, serve, stop } from 'live-page';

export interface WatchOptions {
  root: string;
  /** Absolute path of the architecture file, when not the default. */
  configPath?: string;
  port: number;
  open: boolean;
}

export interface Output {
  log: (s: string) => void;
  error: (s: string) => void;
  dim: (s: string) => string;
  fixed: (s: string) => string;
  violation: (v: Violation) => void;
}

const BIN = fileURLToPath(new URL('./bin.js', import.meta.url));

// The code a server runs: this package's build and those of the @plumbline packages it uses, with the files they read
// at runtime (viz/page, lang-*/queries). A rebuild changes the key (so `watch --detach` replaces an older server) and makes a running server
// restart itself (restartOnChange).
const builds = (): string[] => {
  const deps = Object.keys(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).dependencies);
  const dists = [dirname(BIN), ...deps.filter((d) => d.startsWith('@plumbline/')).map((d) => dirname(fileURLToPath(import.meta.resolve(d))))];
  return dists.flatMap((dist) => [dist, join(dirname(dist), 'page'), join(dirname(dist), 'queries')]).filter((p) => existsSync(p));
};

// One server per root; a running one for another architecture file or another build is replaced.
const serverId = (root: string) => 'plumbline-' + createHash('sha1').update(root).digest('hex').slice(0, 12);
const serverKey = (o: WatchOptions, code: string[]) => JSON.stringify([filesHash(code), o.root, o.configPath ?? null]);

/** Serves the live matrix until stopped (Ctrl-C, `watch --stop`, or no page open for 10 minutes when detached). */
export async function watch(project: Project, o: WatchOptions, out: Output): Promise<never> {
  let dsm = buildDsm(project);
  const code = builds();
  const live = await serve({
    id: serverId(o.root),
    key: serverKey(o, code),
    port: o.port,
    restartOnChange: code,
    page: () => renderHtml(dsm, { liveClient: LIVE_CLIENT }),
  });
  live.publish('dsm', dsm);
  out.log(`Watching ${o.root}: ${dsm.stats.files} files, ${dsm.stats.modules} modules, ${dsm.stats.errors} errors.`);
  out.log(`Live matrix at ${live.url}`);
  if (o.open) openInBrowser(live.url);

  let known = new Set(dsm.violations.map((v) => v.message));
  watchProject(project, {
    onUpdate(r) {
      dsm = buildDsm(project);
      live.publish('dsm', dsm);
      const now = new Set(dsm.violations.map((v) => v.message));
      const changed = r.parsed.length + r.removed.length;
      out.log(out.dim(`${new Date().toLocaleTimeString()} updated ${changed} file(s) in ${r.ms.toFixed(0)} ms${r.configChanged ? ' (config reloaded)' : ''}`));
      for (const v of dsm.violations) if (!known.has(v.message)) out.violation(v);
      for (const m of known) if (!now.has(m)) out.log(`${out.fixed('fixed')} ${m}`);
      known = now;
    },
    onError: (e) => out.error(String(e)),
  });
  return new Promise<never>(() => {});
}

/** Starts the live matrix in the background, or reuses the one running for this root, and returns. */
export async function watchDetached(project: Project, o: WatchOptions, out: Output): Promise<number> {
  const argv = [BIN, 'watch', '-C', o.root, '-p', String(o.port), ...(o.configPath ? ['-c', o.configPath] : [])];
  const { url, reused, log } = await launch({ id: serverId(o.root), key: serverKey(o, builds()), argv, open: o.open });
  const s = buildDsm(project).stats;
  out.log(`Live matrix at ${url}${reused ? ' (already running)' : ''}`);
  out.log(`${s.files} files, ${s.modules} modules, ${s.errors} errors, ${s.warnings} warnings.`);
  out.log(out.dim(`Runs in the background until no page has been open for 10 minutes, or \`plumbline watch --stop\`. Log: ${log}`));
  return 0;
}

/** Stops the background live matrix for this root. */
export async function stopWatch(root: string, out: Output): Promise<number> {
  const stopped = await stop(serverId(root));
  out.log(stopped ? `Stopped the live matrix at ${stopped.url}` : `No live matrix is running for ${root}.`);
  return 0;
}
