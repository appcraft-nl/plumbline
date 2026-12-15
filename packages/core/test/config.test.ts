import { describe, expect, it } from 'vitest';
import { ConfigError, matchGlob, moduleOf, parseConfig } from '../src/index.js';

describe('config', () => {
  it('parses layers, modules and rules', () => {
    const c = parseConfig(`
modules:
  ui: src/ui
  infra: [src/db, src/http]
layers:
  - ui
  - [a, b]
rules:
  - from: ui
    deny: infra
    reason: no
cycles: error
`);
    expect(c.modules).toEqual({ ui: ['src/ui'], infra: ['src/db', 'src/http'] });
    expect(c.layers).toEqual([['ui'], ['a', 'b']]);
    expect(c.rules[0]).toMatchObject({ from: 'ui', deny: ['infra'], severity: 'error', reason: 'no' });
    expect(c.cycles).toBe('error');
  });

  it('rejects rules without deny or allow', () => {
    expect(() => parseConfig('rules:\n  - from: x\n')).toThrow(ConfigError);
  });

  it('groups files into modules', () => {
    const c = parseConfig('modules:\n  db: src/db\n  tests: "**/*.test.ts"\nmoduleDepth: 2\n');
    expect(moduleOf('src/db/x.ts', c)).toBe('db');
    expect(moduleOf('src/ui/a/b.ts', c)).toBe('src/ui');
    expect(moduleOf('src/ui/a.test.ts', c)).toBe('tests');
    expect(moduleOf('main.go', c)).toBe('(root)');
  });

  it('matches globs', () => {
    expect(matchGlob('lang-*', 'lang-go')).toBe(true);
    expect(matchGlob('**/test/**', 'packages/core/test/a.ts')).toBe(true);
    expect(matchGlob('src/*.ts', 'src/a/b.ts')).toBe(false);
  });
});
