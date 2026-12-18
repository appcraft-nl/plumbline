import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { architectureJsonSchema, ConfigError, covers, isExcluded, layerIndex, matchGlob, moduleOf, parseConfig } from '../src/index.js';

describe('config', () => {
  it('warns about dependency cycles by default', () => {
    expect(parseConfig('').cycles).toBe('warn');
  });

  it('parses exclude, layers and rules as paths', () => {
    const c = parseConfig(`
exclude: [examples/, "**/*.test.ts"]
layers:
  - ./src/ui
  - [src/a, src/b]
rules:
  - from: src/ui
    deny: src/infra
    reason: no
cycles: error
`);
    expect(c.exclude).toEqual(['examples', '**/*.test.ts']);
    expect(c.layers).toEqual([['src/ui'], ['src/a', 'src/b']]);
    expect(c.rules[0]).toMatchObject({ from: 'src/ui', deny: ['src/infra'], severity: 'error', reason: 'no' });
    expect(c.cycles).toBe('error');
  });

  it('rejects rules without deny or allow', () => {
    expect(() => parseConfig('rules:\n  - from: x\n')).toThrow(ConfigError);
  });

  it('names what replaces the keys it no longer reads', () => {
    expect(() => parseConfig('include: [src]\n')).toThrow(/"include" is no longer supported: .*exclude/);
    expect(() => parseConfig('modules:\n  ui: src/ui\n')).toThrow(/"modules" is no longer supported: .*by path/);
    expect(() => parseConfig('moduleDepth: 3\n')).toThrow(/"moduleDepth" is no longer supported/);
  });

  it('rejects unknown keys and suggests the closest known one', () => {
    expect(() => parseConfig('rule: []\n')).toThrow('unknown key "rule"; did you mean "rules"?');
    expect(() => parseConfig('rules:\n  - from: x\n    deny: y\n    severty: warn\n'))
      .toThrow('unknown key "severty" in rules[0]; did you mean "severity"?');
    expect(() => parseConfig('owners: [x]\n')).toThrow(/^unknown key "owners"$/);
  });

  it('names the field and what it accepts when a value has the wrong form', () => {
    expect(() => parseConfig('cycles: sometimes\n')).toThrow('"cycles" must be error, warn or off');
    expect(() => parseConfig('rules:\n  - from: x\n    deny: y\n    severity: high\n')).toThrow('"rules[0].severity" must be error or warn');
    expect(() => parseConfig('layers:\n  - {path: src}\n')).toThrow('"layers[0]" must be a path or a list of paths');
    expect(() => parseConfig('- src\n')).toThrow('the architecture file must be a mapping');
  });

  it('reads version 1 and refuses files written for a newer Plumbline', () => {
    expect(parseConfig('version: 1\n').cycles).toBe('warn');
    expect(() => parseConfig('version: 2\n')).toThrow('this file is architecture format version 2; this Plumbline reads version 1. Upgrade Plumbline.');
    expect(() => parseConfig('version: one\n')).toThrow('"version" must be 1');
  });

  it('ships a JSON Schema that matches the parser', () => {
    const shipped = JSON.parse(readFileSync(new URL('../architecture.schema.json', import.meta.url), 'utf8'));
    expect(shipped, 'run `pnpm schema` to regenerate').toEqual(architectureJsonSchema());
    expect(shipped.additionalProperties).toBe(false);
    expect(shipped.properties.rules.items.anyOf).toEqual([{ required: ['deny'] }, { required: ['allow'] }]);
  });
});

describe('modules', () => {
  const c = parseConfig(`
layers:
  - packages/cli
  - packages/lang-*
  - packages/core
  - packages/core/src/parser.ts
rules:
  - from: "**/*.gen.ts"
    deny: [packages/cli]
`);

  it('puts a file in the most specific declared path that covers it', () => {
    expect(moduleOf('packages/cli/src/bin.ts', c)).toBe('packages/cli');
    expect(moduleOf('packages/core/src/dsm.ts', c)).toBe('packages/core');
    expect(moduleOf('packages/core/src/parser.ts', c)).toBe('packages/core/src/parser.ts');
  });

  it('makes a module of each folder a glob matches', () => {
    expect(moduleOf('packages/lang-go/src/index.ts', c)).toBe('packages/lang-go');
    expect(moduleOf('packages/lang-python/src/index.ts', c)).toBe('packages/lang-python');
    expect(moduleOf('packages/core/x.gen.ts', c)).toBe('packages/core/x.gen.ts');
    const folders = parseConfig('layers: ["**/feature", packages/core, packages/core/special]\n');
    expect(moduleOf('packages/core/feature/sub/a.ts', folders)).toBe('packages/core/feature');
    expect(layerIndex(folders, 'packages/core/special')).toBe(2);
  });

  it('groups other files by their first folders', () => {
    expect(moduleOf('tools/build/x/y.ts', c)).toBe('tools/build');
    expect(moduleOf('tools/build/x/y.ts', c, 1)).toBe('tools');
    expect(moduleOf('main.go', c)).toBe('.');
  });

  it('excludes paths with everything below them, and globs', () => {
    const e = parseConfig('exclude: [examples, "**/test/**"]\n');
    expect(isExcluded('examples/ts-shop/src/a.ts', e)).toBe(true);
    expect(isExcluded('examples-two/a.ts', e)).toBe(false);
    expect(isExcluded('packages/core/test/a.ts', e)).toBe(true);
    expect(covers('packages/lang-*', 'packages/lang-go/src/a.ts')).toBe(true);
  });

  it('matches globs', () => {
    expect(matchGlob('lang-*', 'lang-go')).toBe(true);
    expect(matchGlob('**/test/**', 'packages/core/test/a.ts')).toBe(true);
    expect(matchGlob('src/*.ts', 'src/a/b.ts')).toBe(false);
  });
});
