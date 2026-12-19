// What a matrix page may ask of the extension (page/vscode.js posts these). The webview's messages are input like any
// other: check them before acting. No `vscode` import, so it can be unit-tested.

export type PageMessage =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  /** Open a project file, at a 1-based line when given. */
  | { type: 'open'; path: string; line?: number };

/** The message, if it is one the page sends; an `open` only for a file of the project (`files`, relative paths). */
export function parsePageMessage(message: unknown, files: ReadonlyMap<string, unknown>): PageMessage | undefined {
  if (typeof message !== 'object' || message === null) return undefined;
  const m = message as Record<string, unknown>;
  switch (m.type) {
    case 'ready':
      return { type: 'ready' };
    case 'error':
      return { type: 'error', message: String(m.message) };
    case 'open': {
      if (typeof m.path !== 'string' || !files.has(m.path)) return undefined;
      const line = typeof m.line === 'number' && Number.isInteger(m.line) && m.line > 0 ? m.line : undefined;
      return line === undefined ? { type: 'open', path: m.path } : { type: 'open', path: m.path, line };
    }
    default:
      return undefined;
  }
}
