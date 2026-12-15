import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer } from '@plumbline/mcp';
import { openProject } from '../src/index.js';

const example = join(import.meta.dirname, '../../../examples/ts-shop');

async function connect() {
  const project = await openProject(example);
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
  });

  it('reports current violations and the matrix', async () => {
    const { call } = await connect();
    expect((await call('check_rules')).errors).toBe(3);
    const dsm = await call('get_dsm');
    expect(dsm.modules[0]).toMatchObject({ module: 'ui', dependsOn: { app: 1, domain: 1 } });
    expect((await call('get_architecture')).layers).toHaveLength(4);
  });
});
