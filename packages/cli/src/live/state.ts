// A running server, as a state file in the temp folder: how launch() finds the server for an id, and how the server
// says it is there. Only the server writes it (once it listens) and removes it (when it stops).
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The token-authenticated endpoint used by the launcher. */
export const CONTROL_PATH = '/__plumbline-control';

/** Set in a server that launch() started; its value is the port to take over, or empty. */
export const LAUNCHED_ENV = 'PLUMBLINE_LIVE_LAUNCHED';

/** A server's version: the hash of its build (if it names its code) and its key. launch() and serve() compare it. */
export const versionOf = (key: string, build?: string) => (build ? `${build} ${key}` : key);

export interface State {
  pid: number;
  token: string;
  url: string;
  port: number;
  /** What the server serves (its build and arguments): launch() replaces a server with another version. */
  version: string;
}

/** The state file for `id`; the server's log (when launch() started it) is the same path with `.log`. */
export const statePath = (id: string) => join(tmpdir(), 'plumbline-live-' + id.replace(/[^A-Za-z0-9._-]/g, '_') + '.json');

/** The output of a server that launch() started, next to its state file. */
export const logPath = (id: string) => statePath(id).replace(/\.json$/, '.log');

/** The server for `id` if it is still running, else null. */
export function readState(id: string): State | null {
  try {
    const s = JSON.parse(readFileSync(statePath(id), 'utf8')) as State;
    if (!Number.isSafeInteger(s.pid) || s.pid <= 0 || !Number.isInteger(s.port) || s.port <= 0 || s.port > 65535 ||
      s.url !== `http://127.0.0.1:${s.port}/` || typeof s.version !== 'string' || typeof s.token !== 'string' ||
      !/^[a-f0-9]{64}$/.test(s.token)) return null;
    process.kill(s.pid, 0);
    return s;
  } catch {
    return null;
  }
}

export function writeState(id: string, state: State) {
  const path = statePath(id);
  const temporary = `${path}.${randomBytes(8).toString('hex')}`;
  try {
    writeFileSync(temporary, JSON.stringify(state), { mode: 0o600, flag: 'wx' });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** Removes the state file if it is still this process's: a server that replaced it may have written its own. */
export function releaseState(id: string) {
  try {
    if ((JSON.parse(readFileSync(statePath(id), 'utf8')) as State).pid === process.pid) rmSync(statePath(id), { force: true });
  } catch {}
}
