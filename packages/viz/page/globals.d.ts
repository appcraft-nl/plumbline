// What the page scripts find on window: the matrix renderHtml() inlines, and live.js's client when served live.
import type { Dsm } from '@plumbline/core';

declare global {
  interface Window {
    __DSM__: Dsm;
    livePage?: {
      on(event: 'dsm', fn: (dsm: Dsm) => void): void;
      onStatus(fn: (status: 'live' | 'reconnecting') => void): void;
    };
  }
}
