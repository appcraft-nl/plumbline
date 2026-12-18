import { execFile } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { relativeInside } from '@plumbline/core';

/** Opens a file from the live matrix using its system file association. */
export function openFile(
  req: IncomingMessage,
  res: ServerResponse,
  root: string,
  files: ReadonlyMap<string, unknown>,
  path: string | null,
): void {
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' }).end();
    return;
  }
  // The live server already verifies the loopback Host. Reject requests from other origins.
  if (req.headers.origin !== `http://${req.headers.host}`) {
    res.writeHead(403).end();
    return;
  }

  if (path === null || !files.has(path)) {
    res.writeHead(404).end();
    return;
  }
  let target: string;
  try {
    const project = realpathSync(root);
    target = realpathSync(join(project, path));
    if (relativeInside(project, target) === undefined || !statSync(target).isFile()) {
      res.writeHead(404).end();
      return;
    }
  } catch {
    res.writeHead(404).end();
    return;
  }

  const done = (error: Error | null) => res.writeHead(error ? 500 : 204).end();
  if (process.platform === 'win32') {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Invoke-Item -LiteralPath $env:PLUMBLINE_OPEN_FILE -ErrorAction Stop'], {
      env: { ...process.env, PLUMBLINE_OPEN_FILE: target },
      windowsHide: true,
    }, done);
  } else {
    execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [target], done);
  }
}
