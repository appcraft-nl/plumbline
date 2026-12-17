import { spawn } from 'node:child_process';

/**
 * Opens a URL with the system's default handler. Never throws: when nothing can open it, it says so on stderr and the
 * printed address is enough.
 */
export function openInBrowser(target: string) {
  // Without a display, xdg-open fails silently (or grabs a terminal browser).
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    process.stderr.write(`No display found; open ${target} in a browser.\n`);
    return;
  }
  const [cmd, ...args] =
    process.platform === 'darwin' ? ['open', target]
    : process.platform === 'win32' ? ['cmd', '/c', 'start', '""', target]
    : ['xdg-open', target];
  const child = spawn(cmd!, args, { stdio: 'ignore', detached: true, windowsHide: true });
  child.on('error', () => process.stderr.write(`Could not start ${cmd}; open ${target} in a browser.\n`));
  child.unref();
}
