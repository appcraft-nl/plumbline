import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { architectureJsonSchema, ConfigError, covers, isExcluded, layerIndex, matchGlob, moduleOf, parseConfig } from '../src/index.js';

describe('config', () => {
  it('warns about dependency cycles by default', () => {
    expect(parseConfig('').cycles).toBe('warn');
  });

  it('reads the packages that do I/O, besides the ones Plumbline knows', () => {
    expect(parseConfig('').io).toEqual([]);
    expect(parseConfig('io: [\'@acme/*\', kafkajs]\n').io).toEqual(['@acme/*', 'kafkajs']);
    expect(parseConfig('io: kafkajs\n').io).toEqual(['kafkajs']);
    expect(() => parseConfig('io: 3\n')).toThrow('"io" must be a package name or a list of them');
  });

  it('parses exclude, layers and rules as paths', () => {
    const c = parseConfig(`
exclude: [examples/, "**/*.test.ts"]
layers:
  - path: ./src/ui
    responsibility: Screens, nothing else.
  - siblings:
      - path: src/a/
        responsibility: The a feature.
      - path: src/b
        responsibility: The b feature.
rules:
  - from: src/ui
    deny: src/infra
    reason: no
cycles: error
`);
    expect(c.exclude).toEqual(['examples', '**/*.test.ts']);
    expect(c.layers).toEqual([['src/ui'], ['src/a', 'src/b']]);
    expect(c.pathInfo).toEqual({ 'src/ui': { responsibility: 'Screens, nothing else.' }, 'src/a': { responsibility: 'The a feature.' }, 'src/b': { responsibility: 'The b feature.' } });
    expect(c.rules[0]).toMatchObject({ from: 'src/ui', deny: ['src/infra'], severity: 'error', reason: 'no' });
    expect(c.cycles).toBe('error');
  });

  it('rejects rules without deny or allow', () => {
    expect(() => parseConfig('rules:\n  - from: x\n')).toThrow(ConfigError);
  });

  it('takes a layer as a path or as siblings, not both or neither', () => {
    const entry = (path: string) => `{path: ${path}, responsibility: x}`;
    expect(() => parseConfig('layers:\n  - responsibility: x\n')).toThrow('"layers[0]" needs "path" or "siblings"');
    expect(() => parseConfig(`layers:\n  - path: a\n    siblings: [${entry('b')}]\n`)).toThrow('"layers[0]" needs "path" or "siblings", not both');
    expect(() => parseConfig('layers:\n  - siblings: []\n')).toThrow('"layers[0].siblings" must list at least one path');
    expect(() => parseConfig(`layers:\n  - siblings: [${entry('a')}]\n    responsibility: x\n`))
      .toThrow('"layers[0].responsibility" belongs with a path: give each of the siblings its own');
  });

  it('requires a responsibility for every path in the layers, siblings too', () => {
    const missing = 'is required: say what belongs in the path';
    expect(() => parseConfig('layers:\n  - path: a\n')).toThrow(`"layers[0].responsibility" ${missing}`);
    expect(() => parseConfig('layers:\n  - path: a\n    responsibility:\n')).toThrow(`"layers[0].responsibility" ${missing}`);
    expect(() => parseConfig('layers:\n  - path: a\n    responsibility: " "\n')).toThrow(`"layers[0].responsibility" ${missing}`);
    expect(() => parseConfig('layers:\n  - siblings:\n      - path: a\n        responsibility: x\n      - path: b\n'))
      .toThrow(`"layers[0].siblings[1].responsibility" ${missing}`);
    expect(() => parseConfig('layers:\n  - path: a\n    responsibility: 3\n')).toThrow('"layers[0].responsibility" must be text');
  });

  it('refuses globs in the layers, where each path has its own responsibility, but not in rules', () => {
    const refused = 'must be one path, not a glob: list each path with its own responsibility';
    expect(() => parseConfig('layers:\n  - path: src/features/*\n    responsibility: x\n')).toThrow(`"layers[0].path" ${refused}`);
    expect(() => parseConfig('layers:\n  - siblings: [{path: src/?, responsibility: x}]\n')).toThrow(`"layers[0].siblings[0].path" ${refused}`);
    expect(parseConfig('rules:\n  - from: packages/lang-*\n    deny: "**/internal"\n').rules[0]).toMatchObject({ from: 'packages/lang-*', deny: ['**/internal'] });
  });

  it('rejects unknown keys and suggests the closest known one', () => {
    expect(() => parseConfig('rule: []\n')).toThrow('unknown key "rule"; did you mean "rules"?');
    expect(() => parseConfig('rules:\n  - from: x\n    deny: y\n    severty: warn\n'))
      .toThrow('unknown key "severty" in rules[0]; did you mean "severity"?');
    expect(() => parseConfig('layers:\n  - path: x\n    responsibilty: y\n'))
      .toThrow('unknown key "responsibilty" in layers[0]; did you mean "responsibility"?');
    expect(() => parseConfig('layers:\n  - siblings:\n      - path: x\n        pth: y\n'))
      .toThrow('unknown key "pth" in layers[0].siblings[0]; did you mean "path"?');
  });

  it('says an unknown key may come from a newer Plumbline when it is not a typo', () => {
    expect(() => parseConfig('owners: [x]\n')).toThrow('unknown key "owners"; if a newer Plumbline added it, upgrade Plumbline');
    expect(() => parseConfig('layers:\n  - path: x\n    owner: y\n'))
      .toThrow('unknown key "owner" in layers[0]; if a newer Plumbline added it, upgrade Plumbline');
  });

  it('names the field and what it accepts when a value has the wrong form', () => {
    expect(() => parseConfig('cycles: sometimes\n')).toThrow('"cycles" must be error, warn or off');
    expect(() => parseConfig('rules:\n  - from: x\n    deny: y\n    severity: high\n')).toThrow('"rules[0].severity" must be error or warn');
    expect(() => parseConfig('layers:\n  - 3\n')).toThrow('"layers[0]" must be a mapping with "path" and "responsibility", or "siblings"');
    expect(() => parseConfig('layers:\n  - path: [a, b]\n')).toThrow('"layers[0].path" must be a path');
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
    expect(shipped.properties.layers.items.oneOf).toEqual([
      { required: ['path', 'responsibility'], not: { required: ['siblings'] } },
      { required: ['siblings'], not: { anyOf: [{ required: ['path'] }, { required: ['responsibility'] }] } },
    ]);
    expect(shipped.properties.layers.items.properties.siblings.items.required).toEqual(['path', 'responsibility']);
  });
});

describe('modules', () => {
  const c = parseConfig(`
layers:
  - path: packages/cli
    responsibility: The command line.
  - path: packages/core
    responsibility: The engine.
  - path: packages/core/src/parser.ts
    responsibility: Parsing.
rules:
  - from: packages/lang-*
    deny: [packages/cli]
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
    const folders = parseConfig('layers:\n  - {path: packages/core, responsibility: x}\n  - {path: packages/core/special, responsibility: x}\n'
      + 'rules:\n  - from: "**/feature"\n    deny: other\n');
    expect(moduleOf('packages/core/feature/sub/a.ts', folders)).toBe('packages/core/feature');
  });

  it('gives a path the layer of the most specific path that covers it', () => {
    const nested = parseConfig('layers:\n  - {path: ., responsibility: x}\n  - {path: src/core/special, responsibility: x}\n  - {path: src/core, responsibility: x}\n');
    expect(layerIndex(nested, 'src/core/special/a.ts')).toBe(1);
    expect(layerIndex(nested, 'src/core/a.ts')).toBe(2);
    expect(layerIndex(nested, 'src/core-two/a.ts')).toBe(0);
    expect(layerIndex(c, 'elsewhere/a.ts')).toBe(-1);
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


describe('architecture path matching', () => {
  it('exposes a narrow package subpath with the shared matcher', async () => {
    const matcher = await import('@plumbline/core/glob');
    expect(matcher.hasGlob('src/?')).toBe(true);
    expect(matcher.hasGlob('src/[a]/{b}')).toBe(false);
    expect(matcher.containsPath('.', 'src/a')).toBe(true);
    expect(matcher.matchGlob('**/a', 'a')).toBe(true);
    expect(matcher.covers('src/?', 'src/a/file.ts')).toBe(true);
  });

  it.each([
    ['src/a', 'src/a', true, true],
    ['src/a', 'src/a/file.ts', false, true],
    ['src/a', 'src/ab', false, false],
    ['.', 'src/a', false, true],
    ['.', '.', true, true],
    ['src/*', 'src/a', true, true],
    ['src/*', 'src/a/file.ts', false, true],
    ['src/*', 'other/a', false, false],
    ['src/?', 'src/a', true, true],
    ['src/?', 'src/ab', false, false],
    ['src/?', 'src/a/file.ts', false, true],
    ['src/?', 'src//', false, false],
    ['src/**', 'src/a/b', true, true],
    ['**/a', 'a', true, true],
    ['**/a', 'src/deep/a', true, true],
    ['**/a', 'a/file.ts', false, true],
    ['src/**/a', 'src/a', true, true],
    ['src/**/a', 'src/deep/a', true, true],
    ['a[1]/{b}', 'a[1]/{b}', true, true],
    ['a[1]/{b}', 'a1/b', false, false],
    ['a[1]/{b}', 'a[1]/{b}/c', false, true],
    ['a.+(b)^$|', 'a.+(b)^$|', true, true],
    ['a.+(b)^$|', 'axxb', false, false],
  ] as const)('%s against %s', (pattern, path, exact, covered) => {
    expect(matchGlob(pattern, path)).toBe(exact);
    expect(covers(pattern, path)).toBe(covered);
  });
});
