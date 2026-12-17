// Starting a server process, for launch() and for a server that restarts itself: detached, its output appended to its
// log, and waited for until it sends its URL (see serve()).
import { spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { LAUNCHED_ENV } from './state.js';

export interface SpawnOptions {
  argv: string[];
  env?: Record<string, string>;
  /** The port to take over; 0 for any free one. */
  port?: number;
  log: string;
  append?: boolean;
  timeoutMs?: number;
}

/**
 * Runs `argv` with Node as a detached server. Resolves its URL and pid once it listens, or null when it exits or does
 * not listen within `timeoutMs`.
 */
export async function spawnServer({ argv, env = {}, port = 0, log, append = false, timeoutMs = 15e3 }: SpawnOptions) {
  const out = openSync(log, append ? 'a' : 'w');
  const child = spawn(process.execPath, argv, {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, out, 'ipc'],
    env: { ...process.env, ...env, [LAUNCHED_ENV]: port ? String(port) : '' },
  });
  closeSync(out);
  const ready = await new Promise<{ url: string } | null>((resolve) => {
    const timer = setTimeout(() => {
      child.kill();
      resolve(null);
    }, timeoutMs);
    const done = (v: { url: string } | null) => {
      clearTimeout(timer);
      resolve(v);
    };
    child
      .once('message', (m) => done(m as { url: string }))
      .once('exit', () => done(null))
      .once('error', () => done(null));
  });
  if (!ready) return null;
  child.removeAllListeners();
  child.disconnect();
  child.unref();
  return { url: ready.url, pid: child.pid! };
}
