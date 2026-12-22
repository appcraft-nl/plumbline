import { describe, expect, it } from 'vitest';
import { architectureJsonSchema, architectureLayers, checkPair, layerAbove, parseConfig, sharedBelow, unlistedFolders } from '../src/index.js';

const text = `groups:
  - name: Application
    layers:
      - path: src/web
        responsibility: Screens.
      - path: src/domain
        responsibility: Business rules.
  - name: Tools
    layers:
      - path: scripts
        responsibility: Scripts.
      - siblings:
          - path: lib
            responsibility: Libraries.
          - path: config
            responsibility: Settings.
`;
const config = parseConfig(text);
const messages = (from: string, to: string) => checkPair(config, from, to).map((v) => v.message);

describe('groups of layers', () => {
  it('leave imports between groups alone, whichever way they point', () => {
    for (const [a, b] of [['src/web', 'lib'], ['src/domain', 'scripts'], ['src/domain', 'config']] as const) {
      expect(messages(a, b)).toEqual([]);
      expect(messages(b, a)).toEqual([]);
    }
  });

  it('check the layers inside each group, numbered from its top', () => {
    expect(messages('src/domain', 'src/web')).toEqual([
      'src/domain (layer 2 of Application: Business rules.) depends on src/web (layer 1 of Application: Screens.), but layers may only depend on layers below them',
    ]);
    expect(messages('lib', 'scripts')[0]).toContain('lib (layer 2 of Tools: Libraries.) depends on scripts (layer 1 of Tools: Scripts.)');
    expect(messages('lib', 'config')).toEqual(['lib (Libraries.) and config (Settings.) are siblings in layer 2 of Tools and must not depend on each other']);
    expect(messages('scripts', 'lib')).toEqual([]);
  });

  it('still apply rules between groups', () => {
    const ruled = parseConfig(`${text}rules:\n  - from: src/domain\n    deny: lib\n`);
    expect(checkPair(ruled, 'src/domain', 'lib').map((v) => v.kind)).toEqual(['rule']);
  });

  it('look for a place above or below only inside the group', () => {
    expect(layerAbove(config, 'lib', 'config')).toBe('scripts');
    expect(layerAbove(config, 'scripts', 'lib')).toBeUndefined();
    expect(layerAbove(config, 'src/domain', 'lib')).toBeUndefined();
    expect(sharedBelow(config, 'src/web', 'src/domain')).toBeUndefined();
    expect(sharedBelow(config, 'src/domain', 'scripts')).toBeUndefined();
    expect(checkPair(config, 'src/domain', 'src/web')[0]!.fix).toContain('move it into src/domain. Otherwise'); // the lowest of its group
  });

  it('are listed with their layers', () => {
    expect(architectureLayers(config).map(({ group, layer, paths }) => [group, layer, paths.map((p) => p.path)])).toEqual([
      ['Application', 1, ['src/web']], ['Application', 2, ['src/domain']], ['Tools', 1, ['scripts']], ['Tools', 2, ['lib', 'config']],
    ]);
    expect(unlistedFolders(['lib/a.ts', 'src/web/a.ts', 'other/a.ts'], config)).toEqual(['other']);
  });

  it('take the place of layers, and each have their own name', () => {
    const group = (name: string) => `  - name: ${name}\n    layers: [{path: a, responsibility: x}]\n`;
    expect(() => parseConfig(`layers: []\ngroups:\n${group('A')}`)).toThrow('needs "layers" or "groups", not both');
    expect(() => parseConfig(`groups:\n${group('A')}${group('A')}`)).toThrow('"groups[1].name" is already the name of another group');
    expect(() => parseConfig('groups:\n  - layers: []\n')).toThrow('"groups[0].name" must be text');
    expect(() => parseConfig('groups:\n  - name: A\n')).toThrow('"groups[0].layers" must be a list');
    expect(() => parseConfig('groups:\n  - name: A\n    layers: [{path: a}]\n')).toThrow('"groups[0].layers[0].responsibility" is required');
    expect(() => parseConfig('groups:\n  - name: A\n    layers: [{path: a, responsibilty: x}]\n'))
      .toThrow('unknown key "responsibilty" in groups[0].layers[0]; did you mean "responsibility"?');
    expect(() => parseConfig('groups:\n  - nme: A\n    layers: []\n')).toThrow('unknown key "nme" in groups[0]; did you mean "name"?');
    expect(architectureJsonSchema().not, 'both keys, for editors').toEqual({ required: ['layers', 'groups'] });
  });
});
