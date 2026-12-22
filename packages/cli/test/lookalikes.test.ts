// A copy of what a path may not import, put in a path it may import, dodges the rule without a re-export to follow:
// Plumbline warns when a path imports a name from one file that a file it may not import exports too.
import { spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { findLookalikes, formatEdge } from '@plumbline/core';
import { createServer } from '@plumbline/mcp';
import { openProject } from '../src/index.js';
import { bin, tempDir, writeProjectFiles } from './helpers.js';

const ARCHITECTURE = `
layers:
  - path: src/ui
    responsibility: Screens.
  - path: src/app
    responsibility: Use cases.
  - path: src/domain
    responsibility: Business rules.
rules:
  - name: UI goes through the application layer
    from: src/ui
    allow: [src/app]
`;

let dir: string;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function project(files: Record<string, string>, architecture = ARCHITECTURE) {
  dir = tempDir('lookalikes');
  writeProjectFiles(dir, { 'architecture.yml': architecture, ...files });
  return openProject(dir);
}

const DOMAIN = { 'src/domain/pricing.ts': 'export const price = (n: number) => n;\nexport const formatPrice = (n: number) => `€${n}`;\nexport default price;\n' };
const UI = { 'src/ui/App.tsx': "import { formatPrice } from '../app/pricing';\nexport const App = () => formatPrice(1);\n" };

describe('look-alikes', () => {
  it('are names a path imports from a file it may use, which a file it may not use exports too', async () => {
    const p = await project({ ...DOMAIN, ...UI, 'src/app/pricing.ts': 'export const formatPrice = (n: number) => `€${n}`;\n' });
    const [l, ...rest] = findLookalikes(p);
    expect(rest).toEqual([]);
    expect(l).toMatchObject({ file: 'src/app/pricing.ts', name: 'formatPrice', original: 'src/domain/pricing.ts', severity: 'warn' });
    expect(l!.edges.map(formatEdge)).toEqual(['src/ui/App.tsx:1 -> src/app/pricing.ts']);
    expect(l!.message).toBe('src/app/pricing.ts exports `formatPrice` like src/domain/pricing.ts, which src/ui may not import');
    expect(l!.fix).toBe('If it is a copy, or only passes the call on, call the original from code in src/app that does what src/ui needs, '
      + 'or move it to src/ui if only src/ui needs it.');
  });

  it('include thin wrappers under the same name', async () => {
    const p = await project({
      ...DOMAIN, ...UI,
      'src/app/pricing.ts': "import { formatPrice as format } from '../domain/pricing';\nexport const formatPrice = (n: number) => format(n);\n",
    });
    expect(findLookalikes(p).map((l) => l.file)).toEqual(['src/app/pricing.ts']);
  });

  it('include functions under another name that only pass the call on', async () => {
    const p = await project({
      ...DOMAIN,
      'src/ui/App.tsx': "import { formatCheckoutPrice, pay, total } from '../app/checkout';\nexport const App = () => [formatCheckoutPrice(1), pay(1), total];\n",
      'src/app/checkout.ts': [
        "import { formatPrice } from '../domain/pricing';",
        "import * as pricing from '../domain/pricing';",
        'export function formatCheckoutPrice(amount: number) {\n  return formatPrice(amount);\n}',
        'export const pay = async (n: number) => await pricing.price(n);',
        'export const total = formatPrice;',
      ].join('\n') + '\n',
    });
    expect(p.files.get('src/app/checkout.ts')!.imports.map((i) => i.forwardedAs)).toEqual([
      [['formatCheckoutPrice', 'formatPrice'], ['total', 'formatPrice']], [['pay', 'price']],
    ]);
    const found = findLookalikes(p);
    expect(found.map((l) => [l.name, l.forwards, l.original])).toEqual([
      ['formatCheckoutPrice', 'formatPrice', 'src/domain/pricing.ts'], ['pay', 'price', 'src/domain/pricing.ts'],
      ['total', 'formatPrice', 'src/domain/pricing.ts'],
    ]);
    expect(found[0]!.message).toBe('src/app/checkout.ts exports `formatCheckoutPrice`, which only passes the call on to `formatPrice` '
      + 'from src/domain/pricing.ts, which src/ui may not import');
    expect(found[0]!.fix).toBe('Give `formatCheckoutPrice` code of its own that does what src/ui needs, or move `formatPrice` to src/ui '
      + 'if only src/ui needs it.');
  });

  it('leave alone functions that change the arguments or add code around the call', async () => {
    const p = await project({
      ...DOMAIN,
      'src/ui/App.tsx': "import { label, twice, local } from '../app/checkout';\nexport const App = () => [label(1), twice(1), local(1)];\n",
      'src/app/checkout.ts': [
        "import { formatPrice, price } from '../domain/pricing';",
        'export const label = (n: number) => `Pay ${formatPrice(n)}`;',
        'export function twice(n: number) {\n  return price(n * 2);\n}',
        'const own = (n: number) => n;',
        'export const local = (n: number) => own(n);',
      ].join('\n') + '\n',
    });
    expect(findLookalikes(p)).toEqual([]);
  });

  it('report a same-name wrapper once, as passing the call on', async () => {
    const p = await project({
      ...DOMAIN, ...UI,
      'src/app/pricing.ts': "import { formatPrice as format } from '../domain/pricing';\nexport const formatPrice = (n: number) => format(n);\n",
    });
    expect(findLookalikes(p).map((l) => l.forwards)).toEqual(['formatPrice']);
  });

  it('leave alone names the importer may import from both files, and default exports', async () => {
    const p = await project({
      ...DOMAIN,
      'src/app/pricing.ts': 'export const formatPrice = (n: number) => `€${n}`;\nexport default formatPrice;\n',
      'src/app/checkout.ts': "import price, { formatPrice } from './pricing';\nexport const checkout = () => price(formatPrice(1));\n",
      'src/ui/App.tsx': "import price from '../app/pricing';\nimport { formatPrice } from './format';\nexport const App = () => formatPrice(price(1));\n",
      'src/ui/format.ts': 'export const formatPrice = (n: number) => `€${n}`;\n',
    });
    expect(findLookalikes(p)).toEqual([]);
  });

  it('skip files in the importer’s own path, and say to share the code when the copy may not import the original', async () => {
    const p = await project(
      { ...UI, 'src/app/pricing.ts': 'export const formatPrice = (n: number) => `€${n}`;\n', 'src/ui/format.ts': 'export const formatPrice = (n: number) => `${n}`;\n' },
      'layers: [{path: src/ui, responsibility: Screens.}, {path: src/app, responsibility: Use cases.}]\nrules:\n  - from: src/ui\n    deny: [src/ui]\n',
    );
    expect(findLookalikes(p)).toEqual([]);
    const q = await project(
      { ...DOMAIN, ...UI, 'src/app/pricing.ts': 'export const formatPrice = (n: number) => `€${n}`;\n' },
      `${ARCHITECTURE}  - from: src/app\n    deny: [src/domain]\n`,
    );
    expect(findLookalikes(q)[0]!.fix).toBe('If it is a copy, keep one, in a path every file that uses it may import.');
  });
});

describe('look-alikes are reported', () => {
  const COPY = { ...DOMAIN, ...UI, 'src/app/pricing.ts': 'export const formatPrice = (n: number) => `€${n}`;\n' };
  const cli = (...args: string[]) => spawnSync(process.execPath, [bin, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

  it('by plumbline check as warnings, which fail only with --strict', async () => {
    await project(COPY);
    const text = cli('check');
    expect(text.status).toBe(0);
    expect(text.stdout).toContain('warn  src/app/pricing.ts exports `formatPrice` like src/domain/pricing.ts, which src/ui may not import');
    expect(text.stdout).toContain('      src/ui/App.tsx:1 -> src/app/pricing.ts');
    expect(text.stdout).toContain('0 error(s), 1 warning(s)');
    expect(cli('check', '--strict').status).toBe(1);
    expect(JSON.parse(cli('check', '--json').stdout).stats.warnings).toBe(1);
    expect(JSON.parse(cli('check', '--json').stdout).lookalikes).toEqual([expect.objectContaining({ file: 'src/app/pricing.ts', name: 'formatPrice' })]);
    expect(cli('check', '--format', 'github').stdout).toContain('::warning file=src/ui/App.tsx,line=1,title=Plumbline look-alike::src/app/pricing.ts exports');
  });

  it('escapes GitHub annotation properties and messages', async () => {
    await project({
      ...DOMAIN,
      'src/ui/a,b.ts': "import { price } from '../domain/pricing';\nexport const total = price(1);\n",
    }, ARCHITECTURE.replace('    allow:', '    reason: "percent %\\n::warning::injected"\n    allow:'));
    const output = cli('check', '--format', 'github').stdout;
    expect(output).toContain('file=src/ui/a%2Cb.ts');
    expect(output).toContain('percent %25%0A::warning::injected');
    expect(output).not.toContain('\n::warning::injected');
  });

  it('by the MCP check_rules tool', async () => {
    const p = await project(COPY);
    const server = createServer(p);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test', version: '0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    const r = await client.callTool({ name: 'check_rules', arguments: {} });
    const result = JSON.parse((r.content as { text: string }[])[0]!.text);
    expect(result).toMatchObject({ errors: 0, warnings: 1, violations: [] });
    expect(result.lookalikes).toEqual([expect.objectContaining({
      file: 'src/app/pricing.ts', name: 'formatPrice', original: 'src/domain/pricing.ts', imports: ['src/ui/App.tsx:1 -> src/app/pricing.ts'],
    })]);
  });

  it('by the edit hook, for the copy and for its importer', async () => {
    await project(COPY);
    const hook = (file: string) => {
      const event = { cwd: dir, tool_name: 'Edit', tool_input: { file_path: join(dir, file) } };
      const r = spawnSync(process.execPath, [bin, 'hook', '-C', dir], { input: JSON.stringify(event), encoding: 'utf8' });
      return r.stdout.trim() ? JSON.parse(r.stdout).reason as string : '';
    };
    for (const file of ['src/app/pricing.ts', 'src/ui/App.tsx']) {
      expect(hook(file)).toContain('- [warn] src/app/pricing.ts exports `formatPrice` like src/domain/pricing.ts, which src/ui may not import');
    }
    expect(hook('src/domain/pricing.ts')).toBe('');
  });
});
