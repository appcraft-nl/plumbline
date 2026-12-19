// `plumbline watch`: the live matrix. In the foreground it serves the page and prints violations as they come and go;
// with --detach the same command runs as a background server (one per project root, reused) and this one returns.
// A background server restarts itself after a rebuild of Plumbline, and open pages reload.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildDsm, watchProject, type Dsm } from '@plumbline/core';
import { renderHtml, type LiveEvents } from '@plumbline/viz';
import { builds } from './builds.js';
import { openProject } from './index.js';
import { launch, stop } from './live/launch.js';
import { openFile } from './live/open-file.js';
import { openInBrowser } from './live/open.js';
import { serve } from './live/serve.js';
import { dim, green, printViolation, red } from './print.js';

export interface WatchOptions {
  root: string;
  /** Absolute path of the architecture file, when not the default. */
  configPath?: string;
  port: number;
  open: boolean;
}

const BIN = fileURLToPath(new URL('./bin.js', import.meta.url));
const STATS = '/stats.json';

// One server per root; a running one for another architecture file or another build is replaced.
const serverId = (root: string) => createHash('sha1').update(root).digest('hex').slice(0, 12);
const serverKey = (o: WatchOptions) => JSON.stringify(o.configPath ?? null);

/** Serves the live matrix until stopped (Ctrl-C, `watch --stop`, or no page open for 10 minutes when detached). */
export async function watch(o: WatchOptions): Promise<never> {
  const project = await openProject(o.root, o.configPath);
  let dsm = buildDsm(project);
  // Rendered on request: pages already open get each update as a `dsm` event.
  let html: string | undefined;
  const live = await serve<LiveEvents>({
    id: serverId(o.root),
    key: serverKey(o),
    code: builds(),
    port: o.port,
    page: () => (html ??= renderHtml(dsm, { host: 'live' })),
    handle(req, res, url) {
      if (url.pathname === '/open-file') {
        openFile(req, res, project.root, project.files, url.searchParams.get('path'));
        return true;
      }
      if (url.pathname !== STATS) return false;
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(dsm.stats));
      return true;
    },
  });
  live.publish('dsm', dsm);
  console.log(`Watching ${o.root}: ${dsm.stats.files} files, ${dsm.stats.folders} folders, ${dsm.stats.errors} errors.`);
  console.log(`Live matrix at ${live.url}`);
  if (o.open) openInBrowser(live.url);

  let known = new Set(dsm.violations.map((v) => v.message));
  watchProject(project, {
    onUpdate(r) {
      dsm = buildDsm(project);
      html = undefined;
      live.publish('dsm', dsm);
      const now = new Set(dsm.violations.map((v) => v.message));
      const changed = r.parsed.length + r.removed.length;
      console.log(dim(`${new Date().toLocaleTimeString()} updated ${changed} file(s) in ${r.ms.toFixed(0)} ms${r.configChanged ? ' (config reloaded)' : ''}`));
      for (const v of dsm.violations) if (!known.has(v.message)) printViolation(v);
      for (const m of known) if (!now.has(m)) console.log(`${green('fixed')} ${m}`);
      known = now;
    },
    onError: (e) => console.error(red(String(e))),
  });
  return new Promise<never>(() => {});
}

/** Starts the live matrix in the background, or reuses the one running for this root, and returns. */
export async function watchDetached(o: WatchOptions): Promise<number> {
  const argv = [BIN, 'watch', '-C', o.root, '-p', String(o.port), ...(o.configPath ? ['-c', o.configPath] : [])];
  const { url, reused, log } = await launch({ id: serverId(o.root), key: serverKey(o), code: builds(), argv, open: o.open });
  // The server has analysed the project already: ask it rather than scanning again here.
  const s = (await (await fetch(new URL(STATS, url))).json()) as Dsm['stats'];
  console.log(`Live matrix at ${url}${reused ? ' (already running)' : ''}`);
  console.log(`${count(s.files, 'file')}, ${count(s.folders, 'folder')}, ${count(s.errors, 'error')}, ${count(s.warnings, 'warning')}.`);
  console.log(dim(`Runs in the background until no page has been open for 10 minutes, or \`plumbline watch --stop\`. Log: ${log}`));
  return 0;
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** Stops the background live matrix for this root. */
export async function stopWatch(root: string): Promise<number> {
  const stopped = await stop(serverId(root));
  console.log(stopped ? `Stopped the live matrix at ${stopped.url}` : `No live matrix is running for ${root}.`);
  return 0;
}
