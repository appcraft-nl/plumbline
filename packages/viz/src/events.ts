// What a live matrix server publishes to its page, by event name (served by the CLI, read by page/live.js).
import type { Dsm } from '@plumbline/core';

// A type, not an interface, so it fits the server's open-ended event map.
export type LiveEvents = {
  /** The latest matrix, after each re-analysis. */
  dsm: Dsm;
};
