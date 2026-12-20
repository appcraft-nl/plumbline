import { describe, expect, it } from 'vitest';
import { checkGraph, checkPair, parseConfig, type Violation } from '../src/index.js';

const config = parseConfig(`
layers:
  - path: src/ui
  - siblings:
      - path: src/app
      - path: src/jobs
  - path: src/domain
rules:
  - from: src/ui
    deny: src/app/internal
  - from: src/jobs
    allow: [src/domain, src/app/api]
`);

const fixes = (from: string, to: string) => checkPair(config, from, to).map((v) => v.fix);

describe('violation fixes', () => {
  it('moves pure code down, and otherwise inverts the dependency, for a layer violation', () => {
    expect(fixes('src/app', 'src/ui')).toEqual([
      'Keep src/app independent of src/ui. If what src/app uses from src/ui is pure (no I/O, and no imports of its own '
      + 'from src/ui or from packages), move it into src/app or a lower layer. Otherwise invert the dependency: declare '
      + 'what src/app needs in src/app (an interface or a function type), implement it in src/ui, and pass the '
      + 'implementation in from code that uses both.',
    ]);
  });

  it('does not offer a lower layer below the lowest one', () => {
    expect(fixes('src/domain', 'src/app')[0]).toContain('move it into src/domain. Otherwise invert');
  });

  it('passes the implementation in from the layer above both', () => {
    expect(fixes('src/domain', 'src/app')[0]).toMatch(/and pass the implementation in from a layer above both \(src\/ui\)\.$/);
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
      'Have code in src/domain or src/app/api do what src/jobs needs from src/app/internal, instead of importing src/app/internal from src/jobs directly. '
      + 'Ensure a good layer-boundary fit by refactoring the logic that is now inside "src/jobs" towards "src/domain" or "src/app/api".',
    );
  });
});

describe('what not to do about a sibling dependency', () => {
  it('rules out moving I/O into the layer below', () => {
    expect(checkPair(config, 'src/app', 'src/jobs')[0]!.avoid[0]).toBe(
      'moving code that does I/O (logging, persistence, network) into a lower layer to make the import local',
    );
  });
});

const rule = (vs: Violation[]) => vs.find((v) => v.kind === 'rule');
const edge = (from: string, to: string, names?: string[], line = 1) => ({ from, to, line, specifier: `./${to}`, ...(names ? { names } : {}) });

describe('violation fixes with the imports behind them', () => {
  it('name what is used and the file it comes from', () => {
    const v = rule(checkPair(config, 'src/jobs', 'src/app/internal', [edge('src/jobs/run.ts', 'src/app/internal/queue.ts', ['enqueue', 'drain'])]));
    expect(v!.fix).toBe('src/jobs uses `enqueue`, `drain` from src/app/internal/queue.ts: call them from code in src/domain or src/app/api '
      + 'that does what src/jobs needs, or move them to src/jobs if only src/jobs needs them. Ensure a good layer-boundary fit by '
      + 'refactoring the logic that is now inside "src/jobs" towards "src/domain" or "src/app/api".');
  });

  it('leave a deny rule without it: the rule names no path to move towards', () => {
    expect(fixes('src/ui', 'src/app/internal').at(-1)).not.toContain('layer-boundary fit');
  });

  it('name each file, and files whose names are not known', () => {
    const [v] = checkPair(config, 'src/app', 'src/ui', [
      edge('src/app/a.ts', 'src/ui/format.ts', ['formatPrice']), edge('src/app/b.ts', 'src/ui/format.ts', ['formatPrice', '*']),
      edge('src/app/c.ts', 'src/ui/theme.ts'),
    ]);
    expect(v!.fix).toMatch(/^Keep src\/app independent of src\/ui\. If `formatPrice` from src\/ui\/format\.ts and src\/ui\/theme\.ts are pure /);
    expect(v!.fix).toContain('no imports of their own from src/ui or from packages), move them into src/app or a lower layer.');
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

  it('rules out the same for a layer violation, without allowed paths to name, and moving I/O down', () => {
    expect(checkPair(config, 'src/app', 'src/ui')[0]!.avoid).toEqual([
      'moving code that does I/O (logging, persistence, network) into src/app to make the import local',
      're-exporting it from another path: Plumbline follows re-exports',
      'copying it into another path, or wrapping it there without code of its own',
      'changing architecture.yml to allow the dependency, unless the user asks',
      'importing the same file by another path or alias: Plumbline resolves them all',
    ]);
  });
});

describe('a cycle caused by errors', () => {
  /** A dependency per pair, with `imports` imports (1 by default): without layers the lightest one breaks a cycle. */
  const graphOf = (...pairs: [string, string, number?][]) => {
    const deps = new Map<string, Map<string, ReturnType<typeof edge>[]>>();
    for (const [from, to, imports = 1] of pairs) {
      const row = deps.get(from) ?? new Map();
      deps.set(from, row);
      row.set(to, Array.from({ length: imports }, (_, i) => edge(`${from}/a.ts`, `${to}/b.ts`, ['x'], i + 1)));
    }
    const modules = [...new Set(pairs.flatMap(([from, to]) => [from, to]))];
    return { modules, deps, sizes: new Map(modules.map((m) => [m, 1])) };
  };
  const cycleOf = (text: string, ...pairs: [string, string, number?][]) =>
    checkGraph(graphOf(...pairs), parseConfig(text)).find((v) => v.kind === 'cycle')!;
  const layered = 'layers:\n  - path: src/app\n  - path: src/domain\ncycles: warn\n';

  it('names a rule error that closes the cycle', () => {
    const cycle = cycleOf('rules:\n  - from: src/b\n    deny: [src/a]\ncycles: warn\n', ['src/a', 'src/b', 2], ['src/b', 'src/a']);
    expect(cycle.causedBy).toEqual([{ kind: 'rule', from: 'src/b', to: 'src/a' }]);
    expect(cycle.message).toBe('dependency cycle between src/a, src/b, caused by the rule violation src/b → src/a: fixing that breaks it');
    expect(cycle.fix).toContain('Keep the cycle\'s other imports: src/a → src/b (`x` from src/b/b.ts) is allowed.');
  });

  it('is not caused by a rule that only warns', () => {
    const cycle = cycleOf('rules:\n  - from: src/b\n    deny: [src/a]\n    severity: warn\ncycles: warn\n', ['src/a', 'src/b', 2], ['src/b', 'src/a']);
    expect(cycle.causedBy).toBeUndefined();
    expect(cycle.message).toMatch(/; remove src\/b → src\/a to break it$/);
  });

  it('leaves out the keep advice when the cycle has no other allowed imports', () => {
    const cycle = cycleOf(`${layered}rules:\n  - from: src/app\n    deny: [src/domain]\n`, ['src/app', 'src/domain'], ['src/domain', 'src/app']);
    expect(cycle.causedBy).toEqual([{ kind: 'layer', from: 'src/domain', to: 'src/app' }]);
    expect(cycle.fix).toBe('Fix the layer violation src/domain → src/app: that breaks the cycle.');
    expect(cycle.avoid[0]).toMatch(/^moving code that does I\/O/);
  });

  it('describes each path of the cycle once', () => {
    const described = 'layers:\n  - path: src/app\n    responsibility: Use cases.\n  - path: src/domain\n    responsibility: Business rules.\ncycles: warn\n';
    const cycle = cycleOf(described, ['src/app', 'src/domain', 2], ['src/domain', 'src/app']);
    expect(cycle.message).toBe('dependency cycle between src/app (Use cases.), src/domain (Business rules.), '
      + 'caused by the layer violation src/domain → src/app: fixing that breaks it');
  });
});

describe('path responsibilities in messages', () => {
  const described = parseConfig(`
layers:
  - path: src/ui
    responsibility: Screens and user interaction.
  - siblings:
      - path: src/app
        responsibility: Use cases.
      - path: src/jobs
  - path: src/domain
    responsibility: Business rules.
rules:
  - name: UI goes through the application layer
    from: src/ui
    allow: [src/app]
`);
  const messages = (from: string, to: string) => checkPair(described, from, to).map((v) => v.message);

  it('follows the layer number of each path in a layer violation', () => {
    expect(messages('src/domain', 'src/app')).toEqual([
      'src/domain (layer 3: Business rules.) depends on src/app (layer 2: Use cases.), but layers may only depend on layers below them',
    ]);
  });

  it('follows each sibling that has one', () => {
    expect(messages('src/app', 'src/jobs')).toEqual(['src/app (Use cases.) and src/jobs are siblings in layer 2 and must not depend on each other']);
  });

  it('names the responsibilities to move logic between, where the paths describe them', () => {
    expect(checkPair(described, 'src/ui', 'src/domain')[0]!.fix).toContain('Ensure a good layer-boundary fit by refactoring the logic '
      + 'that is now inside "Screens and user interaction" towards "Use cases".');
  });

  it('finds the responsibility of a path a glob declares', () => {
    const globbed = parseConfig('layers:\n  - path: src/app\n  - path: src/features/*\n    responsibility: One feature each.\n');
    expect(checkPair(globbed, 'src/features/cart', 'src/app')[0]!.message)
      .toBe('src/features/cart (layer 2: One feature each.) depends on src/app (layer 1), but layers may only depend on layers below them');
  });

  it('follows each path in a rule violation', () => {
    expect(messages('src/ui', 'src/domain')).toEqual([
      'src/ui (Screens and user interaction.) depends on src/domain (Business rules.), which breaks the rule "UI goes through the application layer"',
    ]);
  });
});
