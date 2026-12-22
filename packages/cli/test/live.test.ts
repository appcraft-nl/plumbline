// The background live server behind `plumbline watch`, with a minimal page (fixtures/live-server.mjs, on the build).
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { filesHash, filesStamp } from '../src/live/files.js';
import { launch, stop } from '../src/live/launch.js';
import { listen, serve } from '../src/live/serve.js';
import { readState, statePath } from '../src/live/state.js';
import { subscribe } from './events.js';
import { eventually, tempDir } from './helpers.js';

const fixture = join(import.meta.dirname, 'fixtures/live-server.mjs');
const crash = join(import.meta.dirname, 'fixtures/live-crash.mjs');
let n = 0;
const ids: string[] = [];
const newId = () => {
  const id = `test-${process.pid}-${++n}`;
  ids.push(id);
  return id;
};
afterAll(async () => {
  for (const id of ids) await stop(id);
});

const start = (id: string, key: string, env: Record<string, string> = {}, code?: string[]) =>
  launch({ id, key, code, argv: [fixture], open: false, env: { FIXTURE_ID: id, FIXTURE_KEY: key, ...env } });

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// GET with an explicit Host header, which fetch does not allow.
function get(url: string, host?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    request(new URL(url), { headers: host ? { host } : {} }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c)).on('end', () => resolve({ status: res.statusCode!, body }));
    })
      .on('error', reject)
      .end();
  });
}

describe('launch', () => {
  it('starts a detached server, then reuses it for the same key', async () => {
    const id = newId();
    const first = await start(id, 'a');
    expect(first.reused).toBe(false);
    expect(first.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    expect((await get(first.url)).body).toMatch(/fixture 0/);
    expect(existsSync(statePath(id))).toBe(true);

    const again = await start(id, 'a');
    expect([again.reused, again.pid, again.url]).toEqual([true, first.pid, first.url]);
  });

  it('replaces a server with another key on the same port', async () => {
    const id = newId();
    const first = await start(id, 'a');
    const next = await start(id, 'b');
    expect(next.reused).toBe(false);
    expect(next.pid).not.toBe(first.pid);
    expect(next.url).toBe(first.url);
    await eventually(() => expect(alive(first.pid)).toBe(false));
    expect(readState(id)?.version).toBe('b');
  });

  it('reports a server that does not start, with its output', async () => {
    const id = newId();
    await expect(launch({ id, key: 'a', argv: [crash], open: false })).rejects.toThrow(/no data to serve/);
    expect(readState(id)).toBeNull();
  });
});

describe('serve', () => {
  it('sends the latest value of each event on connect, then every change', async () => {
    const { url } = await start(newId(), 'a');
    const sub = subscribe(url);
    await eventually(() => expect(sub.events.slice(0, 2)).toEqual([['version', 'a'], ['count', 0]]));
    await get(new URL('bump', url).href);
    await eventually(() => expect(sub.events[2]).toEqual(['count', 1]));
    sub.close();
  });

  it('reserves the version event for itself', async () => {
    const live = await serve({ id: 'test-reserved-' + process.pid, key: 'k', page: () => '' });
    try {
      // @ts-expect-error: the type rules it out as well
      expect(() => live.publish('version', 'other')).toThrow(/reserved/);
    } finally {
      await live.close();
    }
  });

  it('leaves no listener behind when it retries a taken port', async () => {
    const blocker = createServer();
    await listen(blocker, 0);
    const port = (blocker.address() as { port: number }).port;
    const server = createServer();
    const count = () => [server.listenerCount('listening'), server.listenerCount('error')];
    const fresh = count(); // an HTTP server has a 'listening' listener of its own
    for (let i = 0; i < 12; i++) await expect(listen(server, port)).rejects.toThrow(/EADDRINUSE/);
    expect(count()).toEqual(fresh);
    blocker.close();
  });

  it('refuses requests for another host name (DNS rebinding)', async () => {
    const { url } = await start(newId(), 'a');
    const port = new URL(url).port;
    expect((await get(url, 'attacker.example:' + port)).status).toBe(403);
    expect((await get(url, 'localhost:' + port)).status).toBe(200);
  });

  it('returns 400 for malformed request targets without stopping the server', async () => {
    const { url } = await start(newId(), 'a');
    const status = await new Promise<number>((resolve, reject) => {
      request(new URL(url), { path: 'http://[' }, (res) => { res.resume(); resolve(res.statusCode!); }).on('error', reject).end();
    });
    expect(status).toBe(400);
    expect((await get(url)).status).toBe(200);
  });

  it('stops by itself when no page has been open for idleMs', async () => {
    const id = newId();
    const { pid, url } = await start(id, 'a', { FIXTURE_IDLE_MS: '300' });
    const sub = subscribe(url);
    await new Promise((r) => setTimeout(r, 600));
    expect(alive(pid), 'an open page keeps it running').toBe(true);
    sub.close();
    await eventually(() => expect(alive(pid)).toBe(false));
    expect(readState(id)).toBeNull();
  });
});

describe('stop', () => {
  it('rejects legacy state that cannot identify the server', () => {
    const id = 'unverified-state-' + process.pid;
    writeFileSync(statePath(id), JSON.stringify({ pid: process.pid, url: 'http://127.0.0.1:1234/', port: 1234, version: 'old' }));
    try {
      expect(readState(id)).toBeNull();
    } finally {
      rmSync(statePath(id), { force: true });
    }
  });

  it('never sends a termination signal if stale state fails authentication', async () => {
    const id = 'stale-auth-' + process.pid;
    const url = 'http://127.0.0.1:1234/';
    const token = '0'.repeat(64);
    writeFileSync(statePath(id), JSON.stringify({ pid: process.pid, url, port: 1234, version: 'old', token }));
    const signal = vi.spyOn(process, 'kill').mockImplementation(() => true);
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 403 }));
    try {
      expect(await stop(id)).toBeNull();
      expect(fetch).toHaveBeenCalledWith(new URL('/__plumbline-control', url), expect.objectContaining({
        method: 'POST', headers: { authorization: `Bearer ${token}` },
      }));
      expect(signal.mock.calls.every(([, value]) => value === 0)).toBe(true);
    } finally {
      signal.mockRestore();
      fetch.mockRestore();
      rmSync(statePath(id), { force: true });
    }
  });

  it('does not stop an unrelated process when a stale state has a reused PID and wrong token', async () => {
    const id = newId();
    const unrelated = await start(id, 'a');
    const stale = newId();
    writeFileSync(statePath(stale), JSON.stringify({ ...readState(id), token: '0'.repeat(64) }));
    expect(await stop(stale)).toBeNull();
    expect((await get(unrelated.url)).status).toBe(200);
    expect(alive(unrelated.pid)).toBe(true);
    expect(existsSync(statePath(stale))).toBe(false);
  });

  it('stops the server and forgets it', async () => {
    const id = newId();
    const { pid } = await start(id, 'a');
    expect((await stop(id))?.pid).toBe(pid);
    expect(alive(pid)).toBe(false);
    expect(existsSync(statePath(id))).toBe(false);
    expect(await stop(id)).toBeNull();
  });
});

describe('code', () => {
  it('hashes and stamps the files under the given paths, leaving out declarations and source maps', () => {
    const dir = tempDir('live-test');
    writeFileSync(join(dir, 'a.js'), 'one');
    const [hash, stamp] = [filesHash([dir]), filesStamp([dir])];
    writeFileSync(join(dir, 'a.d.ts'), 'types');
    writeFileSync(join(dir, 'a.js.map'), 'map');
    expect([filesHash([dir]), filesStamp([dir])]).toEqual([hash, stamp]);
    writeFileSync(join(dir, 'a.js'), 'two');
    expect(filesHash([dir])).not.toBe(hash);
    writeFileSync(join(dir, 'b.js'), 'new');
    expect(filesStamp([dir])).not.toBe(stamp);
    rmSync(dir, { recursive: true });
  });

  it('replaces a launched server with a fresh run of its command when its code changes', async () => {
    const id = newId();
    const dir = tempDir('live-test');
    writeFileSync(join(dir, 'build.js'), 'v1');
    const first = await start(id, 'a', { FIXTURE_CODE: dir }, [dir]);
    expect(first.reused).toBe(false);
    expect((await start(id, 'a', { FIXTURE_CODE: dir }, [dir])).reused, 'same code: reused').toBe(true);
    const before = readState(id)!.version;
    writeFileSync(join(dir, 'build.js'), 'v2');
    await eventually(() => expect(readState(id)?.pid ?? first.pid).not.toBe(first.pid), 10_000);
    const next = readState(id)!;
    expect(next.url, 'same port, so open pages reconnect').toBe(first.url);
    expect(next.version, 'another version, so open pages reload').not.toBe(before);
    expect(next.version).toBe(`${filesHash([dir])} a`);
    await eventually(() => expect(alive(first.pid)).toBe(false));
    rmSync(dir, { recursive: true });
  });

  it('retries a transient hash failure during a rebuild and replaces the server when the files settle', async () => {
    const id = newId();
    const dir = tempDir('live-hash-race');
    try {
      writeFileSync(join(dir, 'build.js'), 'v1');
      const first = await start(id, 'a', { FIXTURE_CODE: dir, FIXTURE_HASH_RACE: '1' }, [dir]);
      writeFileSync(join(dir, 'build.js'), 'v2');
      await eventually(() => expect(existsSync(join(dir, '.hash-race'))).toBe(true));
      await eventually(() => expect(readState(id)?.version).toBe(`${filesHash([dir])} a`), 10_000);
      const next = readState(id)!;
      expect(next.pid).not.toBe(first.pid);
      expect(next.url).toBe(first.url);
      expect((await get(next.url)).status).toBe(200);
    } finally {
      await stop(id);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('keeps running when the changed code does not start', async () => {
    const id = newId();
    const dir = tempDir('live-test');
    writeFileSync(join(dir, 'build.js'), 'v1');
    const first = await start(id, 'a', { FIXTURE_CODE: dir }, [dir]);
    writeFileSync(join(dir, 'build.js'), 'crash');
    await new Promise((r) => setTimeout(r, 3500)); // a poll to notice, one to see it stable, the failed start
    expect(readState(id)?.pid).toBe(first.pid);
    expect((await get(first.url)).status, 'listening again on the same port').toBe(200);
    rmSync(dir, { recursive: true });
  });
});
