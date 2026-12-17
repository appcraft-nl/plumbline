// The launcher side: start a server in the background and return as soon as it listens, so the command that asked for
// the page finishes while the page stays live. One server per id: a running one with the same version is reused; one
// with another version is replaced, and the new server takes over its port so open pages reconnect.
import { readFileSync, rmSync } from 'node:fs';
import { filesHash } from './files.js';
import { openInBrowser } from './open.js';
import { spawnServer } from './spawn.js';
import { logPath, readState, statePath, type State } from './state.js';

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

/** A server's version: its build and key. serve() computes the same. */
export const versionOf = (key: string, code?: string[]) => (code ? `${filesHash(code)} ${key}` : key);

/**
 * Starts the server for `id`, or reuses the running one, and opens its page. Rejects with the server's output when it
 * exits or does not listen within `timeoutMs`.
 */
export async function launch({ id, key, code, argv, env = {}, open = true, timeoutMs = 15e3 }: LaunchOptions): Promise<Launched> {
  const log = logPath(id);
  const current = readState(id);
  if (current?.version === versionOf(key, code) && (await responds(current.url))) {
    if (open) openInBrowser(current.url);
    return { url: current.url, pid: current.pid, reused: true, log };
  }
  if (current) await stopProcess(current.pid);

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
  if (s) await stopProcess(s.pid);
  rmSync(statePath(id), { force: true });
  return s;
}

// SIGTERM, then wait up to 3 s for it to exit (it releases its port and state file); SIGKILL after that.
async function stopProcess(pid: number) {
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    return;
  }
  for (const end = Date.now() + 3000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {}
}

async function responds(url: string) {
  try {
    return (await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}
