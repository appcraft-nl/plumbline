// What a matrix page may ask of the extension (page/vscode.js posts these). The webview's messages are input like any
// other: check them before acting. No `vscode` import, so it can be unit-tested.

export type PageMessage =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  /** Open a project file, at a 1-based line when given. */
  | { type: 'open'; path: string; line?: number }
  /** Count the uses of these cells (from, to), the first first; replaces any earlier request. `fresh`: forget earlier
   * counts first (the user picked "by uses", perhaps because a language server has finished loading). */
  | { type: 'uses'; cells: [from: string, to: string][]; fresh: boolean };

/** The most cells one `uses` request may name: more than a matrix shows at once. */
export const MAX_USES_CELLS = 5000;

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
    case 'uses': {
      if (!Array.isArray(m.cells)) return undefined;
      const cells = m.cells.filter((c): c is [string, string] =>
        Array.isArray(c) && c.length === 2 && typeof c[0] === 'string' && typeof c[1] === 'string');
      return { type: 'uses', cells: cells.slice(0, MAX_USES_CELLS), fresh: m.fresh === true };
    }
    default:
      return undefined;
  }
}
