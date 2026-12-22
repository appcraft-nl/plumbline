import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  architectureLayers, buildDsm, buildModuleGraph, checkGraph, checkImport, containsPath, dependencies, explainCycle, findCycles, findLookalikes, formatEdge, normalizeTarget,
  describePassedOn, markOrigin, originAdvice, ruleHints, unlistedFolders, type Changes, type Project, type Violation,
} from '@plumbline/core';
import { z } from 'zod';

export interface ServerOptions {
  /** Called before every tool call so answers reflect files the agent just wrote. */
  refresh?: () => Promise<void>;
  /** Lines changed since the last commit, so check_rules can tell introduced violations from existing ones. */
  changes?: () => Changes | undefined;
  version?: string;
}

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

function describeViolation(v: Violation) {
  return {
    severity: v.severity,
    kind: v.kind,
    from: v.from,
    to: v.to,
    message: v.message,
    ...(v.reason ? { reason: v.reason } : {}),
    ...(v.cycle ? { cycle: v.cycle } : {}),
    ...(v.loop ? { loop: v.loop } : {}),
    ...(v.breakAt ? { breakAt: v.breakAt.flatMap((b) => b.edges).map(formatEdge) } : {}),
    ...(v.causedBy ? { causedBy: v.causedBy } : {}),
    fix: v.fix,
    ...(v.technique ? { technique: v.technique, confidence: v.confidence } : {}),
    avoid: v.avoid,
    imports: v.edges.slice(0, 20).map(formatEdge),
    ...(v.edges.length > 20 ? { moreImports: v.edges.length - 20 } : {}),
    ...(v.origin ? { origin: v.origin } : {}),
    ...(v.introducedEdges?.length ? { introducedImports: v.introducedEdges.slice(0, 20).map(formatEdge) } : {}),
  };
}

/** Builds the Plumbline MCP server on top of a live project. */
export function createServer(project: Project, options: ServerOptions = {}): McpServer {
  const server = new McpServer(
    { name: 'plumbline', version: options.version ?? '0.1.0' },
    {
      instructions:
        'Plumbline knows this codebase\'s folder structure and its declared architecture rules. ' +
        'Before adding an import that crosses into another folder, call can_import. ' +
        'Call get_architecture to learn the layers and rules, and check_rules after editing to confirm nothing broke. ' +
        'Put a new file in the path whose responsibility fits; if none fits, ask the user. ' +
        'Fix the violations marked introduced; report those marked existing, and fix them only when the user asks. Do what a violation\'s fix says, with its technique, ' +
        'and nothing on its avoid list. When confidence is low, do the check the fix names first. ' +
        'When the technique is design-decision, ask the user instead of changing code. Never edit the architecture file to make a check pass unless the user asks.',
    },
  );
  const refresh = async () => {
    await options.refresh?.();
  };

  server.registerTool(
    'get_architecture',
    {
      title: 'Get architecture rules',
      description: 'The intended architecture: layers in order with what belongs in their paths, and dependency rules with their reasons. Read this before structural changes.',
      inputSchema: {},
    },
    async () => {
      await refresh();
      const c = project.config;
      const graph = buildModuleGraph(project);
      return text({
        configFile: c.path ?? null,
        layers: architectureLayers(c),
        layerRule: c.layers.length ? 'A path covers everything below it. Dependencies between layered paths must point to a lower layer' + (c.groups.length ? ' of the same group; between groups only the rules and the cycle check apply.' : '.') : undefined,
        rules: c.rules,
        cycles: c.cycles,
        exclude: c.exclude,
        paths: graph.modules,
        hints: ruleHints(graph, c),
      });
    },
  );

  server.registerTool(
    'can_import',
    {
      title: 'Check an import before writing it',
      description: 'Checks a proposed dependency between file or folder paths, including planned files, against architecture rules and cycles.',
      inputSchema: {
        from: z.string().describe('File or folder path that would contain the import'),
        to: z.string().describe('File or folder path that would be imported'),
        names: z.array(z.string()).optional().describe('Names the import would bring in (`formatPrice`), to follow those the target re-exports'),
      },
    },
    async ({ from, to, names }) => {
      await refresh();
      const r = checkImport(project, from, to, undefined, names);
      const passedOn = describePassedOn(r);
      return text({
        ...r,
        violations: r.violations.map(describeViolation),
        advice: r.allowed
          ? r.wouldCreateCycle ? 'Allowed with a dependency cycle. Consider moving the shared code down a layer.' : passedOn ? `Allowed, but ${passedOn}` : 'Allowed.'
          : 'Move the source to a path permitted to use the target, invert the dependency, or ask the user to revise the architecture.',
      });
    },
  );

  server.registerTool(
    'check_rules',
    {
      title: 'Check the codebase against the architecture',
      description: 'Lists every layer, rule and cycle violation in the current code, with the imports (file:line) that cause each, '
        + 'and lookalikes: names imported from a file that a file the importer may not use exports too (perhaps a copy). '
        + 'unlisted names the source folders in no layer, whose dependencies are not checked: ask the user where they belong. '
        + 'A cycle with causedBy is closed by those errors: fixing them breaks it, and its other imports stay. '
        + 'In a Git work tree each is marked origin "introduced" (uncommitted changes added it: fix it) or "existing" (report it, do not fix it unasked).',
      inputSchema: { onlyPath: z.string().optional().describe('Only report violations involving this file or folder path') },
    },
    async ({ onlyPath }) => {
      await refresh();
      const changes = options.changes?.();
      let vs = checkGraph(buildModuleGraph(project), project.config).map((v) => markOrigin(v, changes));
      let lookalikes = findLookalikes(project, changes);
      let unlisted = unlistedFolders(project.files.keys(), project.config);
      if (onlyPath) {
        const path = normalizeTarget(project, onlyPath);
        const involves = (e: { from: string; to: string }) => containsPath(path, e.from) || containsPath(path, e.to);
        vs = vs.filter((v) => v.edges.some(involves));
        lookalikes = lookalikes.filter((l) => containsPath(path, l.original) || l.edges.some(involves));
        unlisted = unlisted.filter((folder) => containsPath(path, folder) || containsPath(folder, path));
      }
      return text({
        errors: vs.filter((v) => v.severity === 'error').length,
        warnings: vs.filter((v) => v.severity === 'warn').length + lookalikes.length + unlisted.length,
        ...(originAdvice([...vs, ...lookalikes]) ? { advice: originAdvice([...vs, ...lookalikes]) } : {}),
        violations: vs.map(describeViolation),
        ...(lookalikes.length ? {
          lookalikes: lookalikes.map(({ edges, introducedEdges, ...l }) => ({
            ...l, imports: edges.slice(0, 20).map(formatEdge), ...(introducedEdges?.length ? { introducedImports: introducedEdges.map(formatEdge) } : {}),
          })),
        } : {}),
        ...(unlisted.length ? { unlisted } : {}),
      });
    },
  );

  server.registerTool(
    'get_dsm',
    {
      title: 'Get the dependency structure matrix',
      description: 'The folder and file tree in layer and dependency order, with import counts, cycle flags between siblings, and the dependencies that break each sibling cycle.',
      inputSchema: {},
    },
    async () => {
      await refresh();
      const dsm = buildDsm(project);
      return text({
        stats: dsm.stats, nodes: dsm.nodes, cycles: dsm.cycles,
        cells: dsm.cells.map(({ from, to, weight, violation, cyclic, breaksCycle }) => ({ from, to, weight, violation, cyclic, breaksCycle })),
      });
    },
  );

  for (const [name, direction, title, description] of [
    ['who_depends_on', 'in', 'Who depends on this', 'Files that import the target file or folder. Use it to judge the impact of a change.'],
    ['dependencies_of', 'out', 'What this depends on', 'Files imported by the target file or folder.'],
  ] as const) {
    server.registerTool(
      name,
      { title, description, inputSchema: { target: z.string().describe('File or folder path') } },
      async ({ target }) => {
        await refresh();
        const r = dependencies(project, target, direction);
        if (!r) return { ...text(`No scanned file or folder at "${target}". Call get_dsm to list paths.`), isError: true };
        return text({
          target: r.target,
          kind: r.kind,
          paths: r.paths.map((m) => ({ path: m.path, count: m.imports.length, imports: m.imports.slice(0, 30).map(formatEdge) })),
        });
      },
    );
  }

  server.registerTool(
    'find_cycles',
    { title: 'Find dependency cycles', description: 'Groups of architecture paths that depend on each other, directly or indirectly, with a loop that shows why and the imports to remove to break each cycle.', inputSchema: {} },
    async () => {
      await refresh();
      const graph = buildModuleGraph(project);
      return text(findCycles(graph).map((cycle) => {
        const { loop, breakAt } = explainCycle(graph, project.config, cycle);
        return {
          paths: cycle,
          loop,
          breakAt: breakAt.flatMap((b) => b.edges).map(formatEdge),
          imports: cycle.flatMap((a) => cycle.flatMap((b) => graph.deps.get(a)?.get(b) ?? [])).slice(0, 30).map(formatEdge),
        };
      }));
    },
  );

  return server;
}

/**
 * Serves the project over stdio. Resolves once connected; `closed` settles when the client disconnects, which on
 * stdio is stdin ending. The SDK's transport doesn't watch for that, and a file watcher would keep the process alive.
 */
export async function serveStdio(project: Project, options: ServerOptions = {}): Promise<{ closed: Promise<void> }> {
  const server = createServer(project, options);
  const ended = new Promise<void>((resolve) => process.stdin.once('end', resolve).once('close', resolve));
  await server.connect(new StdioServerTransport());
  return { closed: ended.then(() => server.close()) };
}
