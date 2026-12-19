import { describe, expect, it } from 'vitest';
import { parsePageMessage } from '../src/page-messages.js';

const files = new Map([['src/app.ts', {}]]);

describe('parsePageMessage', () => {
  it('accepts what the page sends', () => {
    expect(parsePageMessage({ type: 'ready' }, files)).toEqual({ type: 'ready' });
    expect(parsePageMessage({ type: 'error', message: 'boom' }, files)).toEqual({ type: 'error', message: 'boom' });
    expect(parsePageMessage({ type: 'open', path: 'src/app.ts', line: 3 }, files)).toEqual({ type: 'open', path: 'src/app.ts', line: 3 });
    expect(parsePageMessage({ type: 'open', path: 'src/app.ts' }, files)).toEqual({ type: 'open', path: 'src/app.ts' });
  });

  it('opens only files of the project', () => {
    for (const path of ['../outside.ts', '/etc/passwd', 'src', 'src/other.ts', 42]) {
      expect(parsePageMessage({ type: 'open', path }, files)).toBeUndefined();
    }
  });

  it('drops a line that is not a positive whole number', () => {
    for (const line of [0, -1, 2.5, '3', null]) {
      expect(parsePageMessage({ type: 'open', path: 'src/app.ts', line }, files)).toEqual({ type: 'open', path: 'src/app.ts' });
    }
  });

  it('ignores anything else', () => {
    for (const message of [null, 'ready', 7, {}, { type: 'run', command: 'rm' }]) expect(parsePageMessage(message, files)).toBeUndefined();
  });
});
