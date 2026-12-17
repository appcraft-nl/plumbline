import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { subscribe } from './events.js';

// End to end: the built CLI, a copy of the TypeScript example, and the page's event stream.
const repo = join(import.meta.dirname, '../../..');
const bin = join(repo, 'packages/cli/dist/bin.js');
const run = async (...args: string[]) => (await promisify(execFile)(process.execPath, [bin, ...args])).stdout;

let root = '';
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'plumbline-watch-'));
  cpSync(join(repo, 'examples/ts-shop'), root, { recursive: true });
});
afterAll(async () => {
  await run('watch', '--stop', '-C', root);
  rmSync(root, { recursive: true, force: true });
});

// The `dsm` events the page receives.
function subscribeDsm(url: string) {
  const sub = subscribe(url);
  const dsms = () => sub.events.filter(([e]) => e === 'dsm').map(([, d]) => d as { stats: { errors: number } });
  return { dsms, close: sub.close };
}

const eventually = (assertion: () => void) => vi.waitFor(assertion, { timeout: 10_000, interval: 50 });

describe('plumbline watch --detach', () => {
  it('serves a live matrix in the background and pushes each re-analysis', async () => {
    const out = await run('watch', '--detach', '--no-open', '-C', root);
    const url = out.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
    expect(url, out).toBeDefined();
    expect(out).toMatch(/3 errors/);

    const html = await (await fetch(url!)).text();
    expect(html).toContain('window.livePage =');

    const page = subscribeDsm(url!);
    await eventually(() => expect(page.dsms()[0]?.stats.errors).toBe(3));

    // A new screen that reaches into infra breaks the UI rule once more.
    writeFileSync(join(root, 'src/ui/Orders.tsx'), "import { db } from '../infra/db';\nexport const Orders = () => db;\n");
    await eventually(() => expect(page.dsms().at(-1)!.stats.errors).toBeGreaterThan(3));
    page.close();
  });

  it('reuses the running server for the same folder', async () => {
    const first = await run('watch', '--detach', '--no-open', '-C', root);
    const again = await run('watch', '--detach', '--no-open', '-C', root);
    expect(again).toMatch(/already running/);
    expect(again.match(/http:\S+/)?.[0]).toBe(first.match(/http:\S+/)?.[0]);
  });

  it('stops it with --stop', async () => {
    await run('watch', '--detach', '--no-open', '-C', root);
    expect(await run('watch', '--stop', '-C', root)).toMatch(/Stopped/);
    expect(await run('watch', '--stop', '-C', root)).toMatch(/No live matrix/);
  });
});
