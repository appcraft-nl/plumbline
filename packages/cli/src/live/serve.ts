// The server side: an HTTP server on 127.0.0.1 that serves the page at / and pushes data to it over server-sent events
// at /events (the page's side is viz/page/live.js). It writes the state file launch() looks for, tells a launching
// process its URL, stops when no page has been open for idleMs, and replaces itself with a fresh run when its own code
// is rebuilt.
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { filesHash, filesStamp } from './files.js';
import { spawnServer } from './spawn.js';
import { CONTROL_PATH, LAUNCHED_ENV, logPath, releaseState, versionOf, writeState } from './state.js';

export interface ServeOptions {
  /** The same id launch() was given. */
  id: string;
  /** What this server serves besides its code (arguments, config). */
  key: string;
  /**
   * Files or folders with the server's code. Their hash is part of the version, which launch() compares and open pages
   * reload on. In a server launch() started, a change to them (checked every second, acted on once they have stayed the
   * same for a second, and only when their content differs) starts the same command again on this port and stops this
   * server. If the new one does not start, this one keeps running.
   */
  code?: string[];
  /** The HTML for GET /. */
  page: () => string;
  /** Other routes: return true when it answered the request. */
  handle?: (req: IncomingMessage, res: ServerResponse, url: URL) => boolean;
  /** The port to listen on when not taking over one (default: any free port; a taken port also falls back to any). */
  port?: number;
  /** Stop when no page has been open this long; 0 never stops (default: 10 minutes when launched, else 0). */
  idleMs?: number;
  /** Called when the server stops by itself (idle, SIGTERM, SIGINT, restart); default: exit. */
  onStop?: () => void;
}

/**
 * The events a server publishes, by name. `version` is reserved: serve() sends it itself, and open pages reload when it
 * changes.
 */
export type ServerEvents = { [event: string]: unknown; version?: never };

export interface LiveServer<Events extends ServerEvents = ServerEvents> {
  url: string;
  port: number;
  /** Sends `data` to every open page as `event`; a page that connects later gets the latest value of each event. */
  publish<K extends keyof Events & string>(event: K, data: Events[K]): void;
  /** The number of open pages. */
  pages(): number;
  /** Stops serving and removes the state file. */
  close(): Promise<void>;
}

const HEARTBEAT_MS = 20e3;
const POLL_MS = 1000;

/** Listens on 127.0.0.1:`port`; rejects when that fails (a taken port), so it can be tried again. */
export const listen = (server: Server, port: number) =>
  new Promise<void>((resolve, reject) => {
    // Each attempt removes both its handlers, so retries don't pile up listeners.
    const onError = (e: Error) => {
      server.off('listening', onListening);
      reject(e);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError).once('listening', onListening).listen(port, '127.0.0.1');
  });

const message = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

export async function serve<Events extends ServerEvents = ServerEvents>(o: ServeOptions): Promise<LiveServer<Events>> {
  const { id, key, code, page, handle, port: preferred = 0, onStop = () => process.exit(0) } = o;
  const launched = process.env[LAUNCHED_ENV] !== undefined;
  const takeOver = Number(process.env[LAUNCHED_ENV]) || 0;
  const idleMs = o.idleMs ?? (launched ? 10 * 60e3 : 0);
  let build = code && filesHash(code);
  const version = versionOf(key, build);
  const token = randomBytes(32).toString('hex');
  const clients = new Set<ServerResponse>();
  const latest = new Map<string, string>([['version', message('version', version)]]); // the latest message of each event
  let port = 0;
  let idle: NodeJS.Timeout | undefined;

  const server = createServer((req, res) => {
    // Only requests for this server's own host name: a DNS-rebinding page on another name can't read it.
    if (req.headers.host !== '127.0.0.1:' + port && req.headers.host !== 'localhost:' + port) return void res.writeHead(403).end();
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      return void res.writeHead(400).end();
    }
    if (url.pathname === CONTROL_PATH) {
      if (req.headers.authorization !== `Bearer ${token}`) return void res.writeHead(403).end();
      if (req.method === 'POST') {
        res.writeHead(204).end(() => void stopBySelf());
      } else if (req.method === 'HEAD') res.writeHead(204).end();
      else res.writeHead(405).end();
      return;
    }
    if (url.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write('retry: 1000\n\n'); // reconnect quickly when a replacing server takes over the port
      for (const m of latest.values()) res.write(m);
      clients.add(res);
      keepAlive();
      req.on('close', () => {
        clients.delete(res);
        keepAlive();
      });
    } else if (handle?.(req, res, url)) {
      // answered
    } else if (url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : page());
    } else res.writeHead(404).end();
  });

  // The server this one replaces may hold its port a moment after SIGTERM; when it stays taken, or the preferred port is
  // taken, any free port.
  for (const end = Date.now() + 3000; ; ) {
    const want = takeOver || preferred;
    const e = await listen(server, want).then(() => null, (e: NodeJS.ErrnoException) => e);
    if (!e) break;
    if (e.code !== 'EADDRINUSE' || !want) throw e;
    if (!takeOver || Date.now() > end) {
      await listen(server, 0);
      break;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  port = (server.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}/`;
  writeState(id, { pid: process.pid, url, port, version, token });

  const heartbeat = setInterval(() => clients.forEach((c) => c.write(': ping\n\n')), HEARTBEAT_MS);
  heartbeat.unref();
  function keepAlive() {
    clearTimeout(idle);
    if (idleMs && !clients.size) idle = setTimeout(stopBySelf, idleMs);
  }
  keepAlive();

  // Frees the port: pages see the connection drop and reconnect, to this server or the one replacing it.
  function stopListening() {
    for (const c of clients) c.end();
    clients.clear();
    const closing = new Promise((r) => server.close(r));
    server.closeAllConnections();
    return closing;
  }
  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    clearInterval(heartbeat);
    clearInterval(watcher);
    releaseState(id);
    if (server.listening) await stopListening();
  }

  let watcher: NodeJS.Timeout | undefined;
  if (launched && code?.length) {
    let seen = filesStamp(code);
    let changed = false;
    let restarting = false;
    watcher = setInterval(async () => {
      if (restarting) return;
      const stamp = filesStamp(code);
      if (stamp !== seen) {
        seen = stamp;
        changed = true;
        return; // wait until a build has finished writing
      }
      if (!changed || stamp === null) return;
      let hash: string;
      try {
        hash = filesHash(code);
      } catch {
        return; // the build changed while hashing; retry after it settles
      }
      changed = false;
      if (hash === build) return;
      build = hash; // a build that does not start is not tried again until the code changes once more
      restarting = true;
      clearTimeout(idle);
      await stopListening();
      const next = await spawnServer({ argv: [...process.execArgv, ...process.argv.slice(1)], port, log: logPath(id), append: true });
      if (next) return void stopBySelf(); // the new server has written its own state; close() leaves it
      console.error('The changed code did not start a server; this one keeps running.');
      await listen(server, port);
      keepAlive();
      restarting = false;
    }, POLL_MS);
    watcher.unref();
  }
  async function stopBySelf() {
    await close();
    onStop();
  }
  process.once('SIGTERM', stopBySelf).once('SIGINT', stopBySelf);

  // A launching process waits for this message (see spawnServer()).
  if (launched && process.send) {
    process.send({ url });
    process.disconnect();
  }

  return {
    url,
    port,
    publish(event, data) {
      if (event === 'version') throw new Error('The version event is reserved: serve() sends it.');
      const m = message(event, data);
      latest.set(event, m);
      for (const c of clients) c.write(m);
    },
    pages: () => clients.size,
    close,
  };
}
