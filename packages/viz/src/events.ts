// What a live matrix host sends its page, by event name: the CLI's server (page/live.js) or the VS Code extension
// (page/vscode.js).
import type { Dsm } from '@plumbline/core';

// A type, not an interface, so it fits the server's open-ended event map.
export type LiveEvents = {
  /** The latest matrix, after each re-analysis. */
  dsm: Dsm;
  /** VS Code only: the file of the active editor, relative to the root. The page reveals and selects it. */
  select: string;
  /** VS Code only: uses counted by language servers for cells the page asked about (`livePage.requestUses`), as
   * [from, to, uses]; null when no language server had data for the cell. */
  uses: [from: string, to: string, uses: number | null][];
};
