// The launcher side: start a server in the background and return as soon as it listens, so the command that asked for
// the page finishes while the page stays live. One server per id: a running one with the same version is reused; one
// with another version is replaced, and the new server takes over its port so open pages reconnect.
import { readFileSync, rmSync } from 'node:fs';
import { filesHash } from './files.js';
import { openInBrowser } from './open.js';
import { spawnServer } from './spawn.js';
import { CONTROL_PATH, logPath, readState, statePath, versionOf, type State } from './state.js';

export interface LaunchOptions {
  /** One server per id. */
  id: string;
  /** What this server would serve besides its code (arguments, config); see serve(). */
  key: string;
  /** Files or folders with the server's code: a rebuild makes another version. See serve(). */
  code?: string[];
  /** The Node script and arguments that run the server; it calls serve() with the same id, key and code. */
  argv: string[];
  /** Extra environment for the server. */
  env?: Record<string, string>;
  /** Open the page in the browser (default true). */
  open?: boolean;
  /** How long the server may take to listen (default 15 s). */
  timeoutMs?: number;
}

export interface Launched {
  url: string;
  pid: number;
  /** A running server was reused. */
  reused: boolean;
  /** The server's output (stdout and stderr), when launch() started it. */
  log: string;
}

/**
 * Starts the server for `id`, or reuses the running one, and opens its page. Rejects with the server's output when it
 * exits or does not listen within `timeoutMs`.
 */
export async function launch({ id, key, code, argv, env = {}, open = true, timeoutMs = 15e3 }: LaunchOptions): Promise<Launched> {
  const log = logPath(id);
  const current = readState(id);
  if (current?.version === versionOf(key, code && filesHash(code)) && (await control(current, 'HEAD'))) {
    if (open) openInBrowser(current.url);
    return { url: current.url, pid: current.pid, reused: true, log };
  }
  if (current) await stopServer(current);

  const ready = await spawnServer({ argv, env, port: current?.port, log, timeoutMs });
  if (!ready) {
    const output = readFileSync(log, 'utf8').trim();
    throw new Error(`The live page server did not start${output ? ':\n' + output : ''} (log: ${log})`);
  }
  if (open) openInBrowser(ready.url);
  return { ...ready, reused: false, log };
}

/** Stops the server for `id` and waits until it has exited. Resolves its state, or null if none was running. */
export async function stop(id: string): Promise<State | null> {
  const s = readState(id);
  const stopped = s && await stopServer(s);
  // A concurrent replacement may have published a new state file.
  const current = readState(id);
  if (!current || (s && current.token === s.token)) rmSync(statePath(id), { force: true });
  return stopped ? s : null;
}

// Only the server holding the state file's random token is authorized to stop itself.
async function stopServer(state: State) {
  if (!await control(state, 'POST')) return false;
  for (const end = Date.now() + 3000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    try {
      process.kill(state.pid, 0);
    } catch {
      return true;
    }
  }
  return true;
}

async function control(state: State, method: 'HEAD' | 'POST') {
  try {
    const response = await fetch(new URL(CONTROL_PATH, state.url), {
      method,
      headers: { authorization: `Bearer ${state.token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(1000),
    });
    return response.status === 204;
  } catch {
    return false;
  }
}
