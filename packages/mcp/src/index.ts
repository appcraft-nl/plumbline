import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  buildDsm, buildModuleGraph, checkGraph, checkImport, dependencies, findCycles,
  type Project, type Violation,
} from '@plumbline/core';
import { z } from 'zod';

export interface ServerOptions {
  /** Called before every tool call so answers reflect files the agent just wrote. */
  refresh?: () => Promise<void>;
  version?: string;
}

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

function describeViolation(v: Violation) {
  return {
    severity: v.severity,
    kind: v.kind,
    message: v.message,
    ...(v.reason ? { reason: v.reason } : {}),
    ...(v.cycle ? { cycle: v.cycle } : {}),
    imports: v.edges.slice(0, 20).map((e) => `${e.from}:${e.line} -> ${e.to}`),
    ...(v.edges.length > 20 ? { moreImports: v.edges.length - 20 } : {}),
  };
}

/** Builds the Plumbline MCP server on top of a live project. */
export function createServer(project: Project, options: ServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: 'plumbline', version: options.version ?? '0.1.0' },
    {
      instructions:
        'Plumbline knows this codebase\'s module structure and its declared architecture rules. ' +
        'Before adding an import that crosses into another folder or module, call can_import. ' +
        'Call get_architecture to learn the layers and rules, and check_rules after editing to confirm nothing broke.',
    },
  );
  const refresh = async () => {
    await options.refresh?.();
  };

  server.registerTool(
    'get_architecture',
    {
      title: 'Get architecture rules',
      description: 'The intended architecture from the repo\'s architecture file: modules, layers (top to bottom) and dependency rules with their reasons. Read this before structural changes.',
      inputSchema: {},
    },
    async () => {
      await refresh();
      const c = project.config;
      return text({
        configFile: c.path ?? null,
        layers: c.layers.map((l, i) => ({ layer: i + 1, modules: l })),
        layerRule: c.layers.length ? 'A module may only depend on modules in layers below it; modules in the same layer must not depend on each other.' : undefined,
        rules: c.rules,
        cycles: c.cycles,
        explicitModules: c.modules,
        moduleDepth: c.moduleDepth,
        modules: [...new Set([...project.files.values()].map((f) => f.module))].sort(),
      });
    },
  );

  server.registerTool(
    'can_import',
    {
      title: 'Check an import before writing it',
      description: 'Answers whether code in `from` may depend on `to` under the architecture rules, and whether it would create a dependency cycle. Each may be a file path (existing or planned), a folder or a module name.',
      inputSchema: {
        from: z.string().describe('File, folder or module that would contain the import'),
        to: z.string().describe('File, folder or module that would be imported'),
      },
    },
    async ({ from, to }) => {
      await refresh();
      const r = checkImport(project, from, to);
      return text({
        allowed: r.allowed,
        fromModule: r.fromModule,
        toModule: r.toModule,
        violations: r.violations.map(describeViolation),
        ...(r.wouldCreateCycle ? { wouldCreateCycle: r.wouldCreateCycle.join(' -> ') } : {}),
        advice: r.allowed
          ? r.wouldCreateCycle ? 'Allowed by the rules, but it closes a dependency cycle. Prefer moving the shared code down a layer.' : 'Allowed.'
          : 'Not allowed. Move the code to a module that may depend on the target, invert the dependency (interface in the lower module), or ask the user to change the architecture file.',
      });
    },
  );

  server.registerTool(
    'check_rules',
    {
      title: 'Check the codebase against the architecture',
      description: 'Lists every layer, rule and cycle violation in the current code, with the imports (file:line) that cause each.',
      inputSchema: { onlyModule: z.string().optional().describe('Only report violations involving this module') },
    },
    async ({ onlyModule }) => {
      await refresh();
      let vs = checkGraph(buildModuleGraph(project), project.config);
      if (onlyModule) vs = vs.filter((v) => v.from === onlyModule || v.to === onlyModule || v.cycle?.includes(onlyModule));
      return text({
        errors: vs.filter((v) => v.severity === 'error').length,
        warnings: vs.filter((v) => v.severity === 'warn').length,
        violations: vs.map(describeViolation),
      });
    },
  );

  server.registerTool(
    'get_dsm',
    {
      title: 'Get the dependency structure matrix',
      description: 'The module-level dependency matrix: modules in dependency order and, for each module, the modules it depends on with import counts.',
      inputSchema: {},
    },
    async () => {
      await refresh();
      const dsm = buildDsm(project);
      const names = dsm.modules.map((m) => m.name);
      const rows = dsm.modules.map((m, i) => ({
        module: m.name,
        files: m.files,
        ...(m.layer ? { layer: m.layer } : {}),
        dependsOn: Object.fromEntries(dsm.cells.filter((c) => c.row === i).sort((a, b) => a.col - b.col).map((c) => [names[c.col], c.weight])),
      }));
      return text({ stats: dsm.stats, modules: rows, cycles: dsm.cycles });
    },
  );

  for (const [name, direction, title, description] of [
    ['who_depends_on', 'in', 'Who depends on this', 'Files and modules that import the target (a file, folder or module). Use it to judge the impact of a change.'],
    ['dependencies_of', 'out', 'What this depends on', 'Files and modules the target (a file, folder or module) imports.'],
  ] as const) {
    server.registerTool(
      name,
      { title, description, inputSchema: { target: z.string().describe('File path, folder or module name') } },
      async ({ target }) => {
        await refresh();
        const r = dependencies(project, target, direction);
        if (!r) return { ...text(`No file or module named "${target}". Call get_dsm to list modules.`), isError: true };
        return text({
          target: r.target,
          kind: r.kind,
          modules: r.modules.map((m) => ({ module: m.module, count: m.imports.length, imports: m.imports.slice(0, 30).map((e) => `${e.from}:${e.line} -> ${e.to}`) })),
        });
      },
    );
  }

  server.registerTool(
    'find_cycles',
    { title: 'Find dependency cycles', description: 'Groups of modules that depend on each other, directly or indirectly.', inputSchema: {} },
    async () => {
      await refresh();
      const graph = buildModuleGraph(project);
      return text(findCycles(graph).map((cycle) => ({
        modules: cycle,
        imports: cycle.flatMap((a) => cycle.flatMap((b) => graph.deps.get(a)?.get(b) ?? [])).slice(0, 30).map((e) => `${e.from}:${e.line} -> ${e.to}`),
      })));
    },
  );

  return server;
}

/** Serves the project over stdio until the client disconnects. */
export async function serveStdio(project: Project, options: ServerOptions = {}): Promise<void> {
  const server = createServer(project, options);
  await server.connect(new StdioServerTransport());
}
