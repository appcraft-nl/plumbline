// What the page scripts find on window: the matrix renderHtml() inlines, and live.js's client when served live.
import type { Dsm } from '@plumbline/core';
import type { LiveEvents } from '../src/events.js';

declare global {
  interface Window {
    __DSM__: Dsm;
    livePage?: {
      on<K extends keyof LiveEvents>(event: K, fn: (data: LiveEvents[K]) => void): void;
      onStatus(fn: (status: 'live' | 'reconnecting') => void): void;
    };
  }
}
