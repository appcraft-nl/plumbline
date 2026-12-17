// A minimal live page for live.test.ts, on the built server: GET /bump publishes the next count; FIXTURE_IDLE_MS sets
// the idle timeout; FIXTURE_CODE is a folder whose change restarts it, as a rebuild of Plumbline would.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '../../dist/live/serve.js';

const code = process.env.FIXTURE_CODE ? [process.env.FIXTURE_CODE] : undefined;
// A build that contains "crash" fails to start.
if (code && readFileSync(join(code[0], 'build.js'), 'utf8') === 'crash') process.exit(3);

let count = 0;
const live = await serve({
  id: process.env.FIXTURE_ID,
  key: process.env.FIXTURE_KEY,
  code,
  page: () => '<!DOCTYPE html><p>fixture ' + count + '</p>',
  idleMs: Number(process.env.FIXTURE_IDLE_MS ?? 60e3),
  handle(req, res, url) {
    if (url.pathname !== '/bump') return false;
    live.publish('count', ++count);
    res.end(String(count));
    return true;
  },
});
live.publish('count', count);
