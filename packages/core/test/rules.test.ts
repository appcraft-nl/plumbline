import { describe, expect, it } from 'vitest';
import { checkPair, parseConfig, type Violation } from '../src/index.js';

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
      'Have code in src/domain or src/app/api do what src/jobs needs from src/app/internal, instead of importing src/app/internal from src/jobs directly.',
    );
  });
});

const rule = (vs: Violation[]) => vs.find((v) => v.kind === 'rule');
const edge = (from: string, to: string, names?: string[], line = 1) => ({ from, to, line, specifier: `./${to}`, ...(names ? { names } : {}) });

describe('violation fixes with the imports behind them', () => {
  it('name what is used and the file it comes from', () => {
    const v = rule(checkPair(config, 'src/jobs', 'src/app/internal', [edge('src/jobs/run.ts', 'src/app/internal/queue.ts', ['enqueue', 'drain'])]));
    expect(v!.fix).toBe('src/jobs uses `enqueue`, `drain` from src/app/internal/queue.ts: call them from code in src/domain or src/app/api '
      + 'that does what src/jobs needs, or move them to src/jobs if only src/jobs needs them.');
  });

  it('name each file, and files whose names are not known', () => {
    const [v] = checkPair(config, 'src/app', 'src/ui', [
      edge('src/app/a.ts', 'src/ui/format.ts', ['formatPrice']), edge('src/app/b.ts', 'src/ui/format.ts', ['formatPrice', '*']),
      edge('src/app/c.ts', 'src/ui/theme.ts'),
    ]);
    expect(v!.fix).toBe('Keep src/app independent of src/ui: move `formatPrice` from src/ui/format.ts and src/ui/theme.ts into src/app '
      + 'or a lower layer, or invert the dependency (declare an interface in src/app and implement it in src/ui).');
  });

  it('say that importing through a re-export counts', () => {
    const e = { ...edge('src/jobs/run.ts', 'src/app/internal/queue.ts', ['enqueue']), via: ['src/domain/jobs.ts'] };
    expect(checkPair(config, 'src/jobs', 'src/app/internal', [e])[0]!.fix).toMatch(
      / src\/domain\/jobs\.ts only passes it on: importing it there counts as importing src\/app\/internal\.$/,
    );
  });
});

describe('what not to do about a violation', () => {
  it('rules out re-exports, copies, the architecture file and other specifiers', () => {
    const v = rule(checkPair(config, 'src/jobs', 'src/app/internal', [edge('src/jobs/run.ts', 'src/app/internal/queue.ts', ['enqueue'])]));
    expect(v!.avoid).toEqual([
      're-exporting `enqueue` from src/domain or src/app/api: Plumbline follows re-exports',
      'copying `enqueue` into src/domain or src/app/api, or wrapping it there without code of its own',
      'changing architecture.yml to allow the dependency, unless the user asks',
      'importing the same file by another path or alias: Plumbline resolves them all',
    ]);
  });

  it('rules out the same for a layer violation, without allowed paths to name', () => {
    expect(checkPair(config, 'src/app', 'src/ui')[0]!.avoid).toEqual([
      're-exporting it from another path: Plumbline follows re-exports',
      'copying it into another path, or wrapping it there without code of its own',
      'changing architecture.yml to allow the dependency, unless the user asks',
      'importing the same file by another path or alias: Plumbline resolves them all',
    ]);
  });
});
