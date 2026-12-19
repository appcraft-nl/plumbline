import { describe, expect, it } from 'vitest';
import { checkPair, parseConfig } from '../src/index.js';

const config = parseConfig(`
layers:
  - src/ui
  - [src/app, src/jobs]
  - src/domain
rules:
  - from: src/ui
    deny: src/app/internal
  - from: src/jobs
    allow: [src/domain, src/app/api]
`);

const fixes = (from: string, to: string) => checkPair(config, from, to).map((v) => v.fix);

describe('violation fixes', () => {
  it('moves code down or inverts the dependency for a layer violation', () => {
    expect(fixes('src/app', 'src/ui')).toEqual([
      'Keep src/app independent of src/ui: move what it uses from src/ui into src/app or a lower layer, '
      + 'or invert the dependency (declare an interface in src/app and implement it in src/ui).',
    ]);
  });

  it('does not offer a lower layer below the lowest one', () => {
    expect(fixes('src/domain', 'src/app')[0]).toContain('into src/domain, or invert');
  });

  it('moves shared code of siblings below them', () => {
    expect(fixes('src/app', 'src/jobs')[0]).toBe(
      'Keep src/app and src/jobs independent: move what src/app uses from src/jobs into a lower layer, '
      + 'or let a higher layer combine the two.',
    );
  });

  it('routes a denied dependency through a permitted path', () => {
    expect(fixes('src/ui', 'src/app/internal')).toEqual([
      'Reach what src/ui needs from src/app/internal through a path the rule permits, '
      + 'or move that code out of src/app/internal to a path src/ui may use.',
    ]);
  });

  it('names the allowed paths for an allow-list rule', () => {
    expect(fixes('src/jobs', 'src/app/internal')).toContain(
      'Reach src/app/internal through src/domain or src/app/api instead of importing it from src/jobs directly.',
    );
  });
});
