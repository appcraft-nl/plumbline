import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { parseConfig } from '@plumbline/core';
import { createServer } from '@plumbline/mcp';
import { openProject } from '../src/index.js';
import { bin, example } from './helpers.js';

const shop = example('ts-shop');

async function connect(project?: Awaited<ReturnType<typeof openProject>>) {
  project ??= await openProject(shop);
  const server = createServer(project);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return JSON.parse((r.content as { text: string }[])[0]!.text);
  };
  return { client, call };
}

describe('MCP server', () => {
  it('exits when its client closes stdin, so no server outlives the editor that started it', () => {
    const r = spawnSync(process.execPath, [bin, 'mcp', '-C', shop], { input: '', encoding: 'utf8', timeout: 10_000 });
    expect(r.signal).toBeNull(); // not killed by the timeout
    expect(r.status).toBe(0);
  });

  it('gives each layer path with its responsibility', async () => {
    const project = await openProject(shop);
    await project.setConfig(parseConfig('layers:\n  - path: src/ui\n    responsibility: Screens.\n  - siblings:\n      - path: src/app\n        responsibility: Use cases.\n      - path: src/domain\n'
      + '        responsibility: Pure business rules, no I/O.\n'));
    const { call } = await connect(project);
    expect((await call('get_architecture')).layers).toEqual([
      { layer: 1, paths: [{ path: 'src/ui', responsibility: 'Screens.' }] },
      { layer: 2, paths: [{ path: 'src/app', responsibility: 'Use cases.' }, { path: 'src/domain', responsibility: 'Pure business rules, no I/O.' }] },
    ]);
  });

  it('tells an agent without the skill where new code goes and how to follow a fix', async () => {
    const { client } = await connect();
    const instructions = client.getInstructions()!;
    for (const term of ['responsibility', 'technique', 'design-decision', 'confidence', 'introduced', 'avoid']) expect(instructions, term).toContain(term);
    expect(instructions).toContain('marked existing, and fix them only when the user asks');
  });

  it('lists the agent tools', async () => {
    const { client } = await connect();
    const names = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(['can_import', 'check_rules', 'dependencies_of', 'find_cycles', 'get_architecture', 'get_dsm', 'who_depends_on']);
  });

  it('blocks an import that breaks a rule and explains why', async () => {
    const { call } = await connect();
    const r = await call('can_import', { from: 'src/ui/Cart.tsx', to: 'src/infra/db.ts' });
    expect(r.allowed).toBe(false);
    expect(r.violations[0].reason).toMatch(/Screens/);
    expect(r.violations[0].avoid).toContain('re-exporting it from src/app: Plumbline follows re-exports');
  });

  it('reports current violations and the matrix', async () => {
    const { call } = await connect();
    expect(await call('check_rules')).toMatchObject({ errors: 2, warnings: 1 });
    const dsm = await call('get_dsm');
    expect(dsm.nodes[0].children[0].path).toBe('src/ui');
    expect(dsm.cells).toContainEqual({ from: 'src/ui', to: 'src/app', weight: 1 });
    expect(dsm.cells).toContainEqual({ from: 'src/ui', to: 'src/domain', weight: 1, violation: 'error' });
    expect((await call('get_architecture')).layers[0]).toMatchObject({ layer: 1, paths: [{ path: 'src/ui' }] });
    expect((await call('check_rules', { onlyPath: 'src/ui/App.tsx' })).violations).toHaveLength(1);
    expect((await call('dependencies_of', { target: 'src/ui' })).paths).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: 'src/domain/pricing.ts' }),
    ]));
    expect((await call('find_cycles'))[0]).toMatchObject({
      paths: ['src/domain', 'src/infra/db.ts'],
      loop: ['src/domain', 'src/infra/db.ts', 'src/domain'],
      breakAt: ['src/domain/order.ts:3 -> src/infra/db.ts'],
    });
    expect((await call('check_rules')).violations).toContainEqual(expect.objectContaining({
      kind: 'cycle', loop: ['src/domain', 'src/infra/db.ts', 'src/domain'], breakAt: ['src/domain/order.ts:3 -> src/infra/db.ts'],
      causedBy: [{ kind: 'layer', from: 'src/domain', to: 'src/infra/db.ts' }],
      fix: expect.stringContaining('Fix the layer violation src/domain → src/infra/db.ts'),
      avoid: expect.arrayContaining(['moving the import into a function or a dynamic import(): it is still a dependency']),
    }));
  });

  it('says which technique the fix of a violation uses, and how sure it is', async () => {
    const { call } = await connect();
    expect((await call('check_rules')).violations).toContainEqual(expect.objectContaining({
      kind: 'layer', technique: 'invert', confidence: 'high', fix: expect.stringContaining('Invert the dependency on `audit`'),
    }));
  });

  it('explains which rules are already covered by layers', async () => {
    const project = await openProject(shop);
    await project.setConfig({
      ...project.config,
      rules: [...project.config.rules, { name: 'domain stays below infra', from: 'src/domain', deny: ['src/infra'] }],
    });
    const { call } = await connect(project);
    expect((await call('get_architecture')).hints).toEqual([expect.stringContaining('domain stays below infra')]);
  });

  it('names the source folders in no layer, within the path asked about', async () => {
    const project = await openProject(shop);
    expect(await (await connect(project)).call('check_rules')).not.toHaveProperty('unlisted');
    await project.setConfig(parseConfig('layers:\n  - path: src/ui\n    responsibility: Screens.\n'));
    const { call } = await connect(project);
    expect((await call('check_rules')).unlisted).toEqual(['src/app', 'src/domain', 'src/infra']);
    expect((await call('check_rules', { onlyPath: 'src/app/checkout.ts' })).unlisted).toEqual(['src/app']);
  });
});
