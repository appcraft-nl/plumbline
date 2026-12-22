// The architecture file's format, defined once: parseConfig() validates with it, and the JSON Schema that editors use
// for completion and inline errors (architecture.schema.json, `pnpm schema`) is generated from it.
import { z } from 'zod';

/**
 * The format version this Plumbline reads. New optional keys keep the version: older Plumblines refuse a key they don't
 * know (see `describeIssue`), so they can't misread the file. Raise it only when an existing key changes meaning.
 * Every layer, path and rule is a mapping so that it can take new keys.
 */
export const FORMAT_VERSION = 1;

/** Where editors find the schema (`# yaml-language-server: $schema=...` at the top of the file). */
export const SCHEMA_URL = 'https://raw.githubusercontent.com/appcraft-nl/plumbline/main/packages/core/architecture.schema.json';

const path = z.string({ error: 'must be a path or glob' });
const paths = z.union([path, z.array(path)], { error: 'must be a path or a list of paths' });
const severity = z.enum(['error', 'warn'], { error: 'must be error or warn' });

// Both are patterns, so that the JSON Schema has them too. An empty `responsibility:` counts as a missing one.
const MISSING = 'is required: say what belongs in the path';
const responsibility = z.string({ error: (issue) => (issue.input == null ? MISSING : 'must be text') }).regex(/\S/, { error: MISSING })
  .describe('What the path is responsible for: what belongs in it, for people and coding agents.');
const onePath = z.string({ error: 'must be a path' })
  .regex(/^[^*?]*$/, { error: 'must be one path, not a glob: list each path with its own responsibility' })
  .describe('A folder or file path; covers everything below it. Not a glob: each path has its own responsibility.');
const layerPath = z.strictObject({ path: onePath, responsibility }, { error: 'must be a mapping with "path" and "responsibility"' });
// A layer is one path, or siblings: paths in the same layer that must not depend on each other. `path` (with its
// `responsibility`) and `siblings` exclude each other, checked below and stated in the JSON Schema.
const layer = z.strictObject({
  path: onePath.optional(),
  responsibility: responsibility.optional(),
  siblings: z.array(layerPath, { error: 'must be a list of mappings with "path" and "responsibility"' })
    .min(1, { error: 'must list at least one path' }).optional()
    .describe('Paths in this layer that must not depend on each other, each a mapping with "path" and "responsibility".'),
}, { error: 'must be a mapping with "path" and "responsibility", or "siblings"' })
  .superRefine((value, ctx) => {
    const problem = (message: string, at: string[] = []) => ctx.addIssue({ code: 'custom', message, path: at });
    if (value.path !== undefined && value.siblings) problem('needs "path" or "siblings", not both');
    else if (value.siblings && value.responsibility !== undefined) problem('belongs with a path: give each of the siblings its own', ['responsibility']);
    else if (value.path === undefined && !value.siblings) problem('needs "path" or "siblings"');
    else if (value.path !== undefined && value.responsibility === undefined) problem(MISSING, ['responsibility']);
  });

const layers = z.array(layer, { error: 'must be a list' });

const group = z.strictObject({
  name: z.string({ error: 'must be text' }).regex(/\S/, { error: 'must not be empty' }).describe('What the group is, shown in reports and above its layers.'),
  layers: layers.describe('The layers of this group, top to bottom, checked among themselves.'),
}, { error: 'must be a mapping with "name" and "layers"' });

const rule = z.strictObject({
  name: z.string({ error: 'must be text' }).optional().describe('Shown in reports; defaults to a description of the rule.'),
  from: path.describe('The path (folder or file) or glob the rule applies to; covers everything below it.'),
  deny: paths.optional().describe('Paths the source may not depend on.'),
  allow: paths.optional().describe('The only paths the source may depend on (besides itself).'),
  severity: severity.optional().describe('Defaults to error.'),
  reason: z.string({ error: 'must be text' }).optional().describe('Why the rule exists, for people and coding agents.'),
}, { error: 'must be a mapping with "from" and "deny" or "allow"' });

export const architectureSchema = z.strictObject({
  version: z.literal(FORMAT_VERSION, { error: `must be ${FORMAT_VERSION}` }).optional()
    .describe('The format version; omitted means 1.'),
  exclude: paths.optional().describe('Additional paths or globs to skip. Build output, dot folders and common test files are skipped by default.'),
  layers: layers.optional()
    .describe('Top to bottom: code may depend only on layers below it. Each layer is a mapping with a "path" and its "responsibility", or with "siblings" that must not depend on each other.'),
  groups: z.array(group, { error: 'must be a list' }).optional()
    .describe('Instead of "layers": parts of the project side by side, each with a "name" and its own "layers". '
      + 'Imports between groups are limited only by rules and the cycle check.'),
  rules: z.array(rule, { error: 'must be a list' }).optional().describe('Dependencies to deny or allow between paths.'),
  cycles: z.enum(['error', 'warn', 'off'], { error: 'must be error, warn or off' }).optional()
    .describe('How dependency cycles between paths are reported; defaults to warn.'),
  io: z.union([z.string(), z.array(z.string())], { error: 'must be a package name or a list of them' }).optional()
    .describe('Packages (or globs over package names, such as @acme/*) that do I/O, besides the Node built-ins and common database, '
      + 'HTTP and mail clients Plumbline knows. Code that reaches them is inverted, not moved, to fix a dependency.'),
}, { error: 'the architecture file must be a mapping' }).superRefine((file, ctx) => {
  if (file.layers && file.groups) ctx.addIssue({ code: 'custom', message: 'the architecture file needs "layers" or "groups", not both' });
  file.groups?.forEach(({ name }, i) => {
    if (file.groups!.findIndex((g) => g.name === name) < i) ctx.addIssue({ code: 'custom', message: 'is already the name of another group', path: ['groups', i, 'name'] });
  });
});

export type ArchitectureFile = z.infer<typeof architectureSchema>;

/** The JSON Schema for the architecture file, as shipped in architecture.schema.json. */
export function architectureJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(architectureSchema, {
    override: ({ zodSchema, jsonSchema }) => {
      if (zodSchema === architectureSchema) jsonSchema.not = { required: ['layers', 'groups'] };
      // A rule needs deny or allow: checked in code, stated here so editors flag it too.
      if (zodSchema === rule) jsonSchema.anyOf = [{ required: ['deny'] }, { required: ['allow'] }];
      // A layer has a path with its responsibility, or siblings that each have their own.
      if (zodSchema === layer) {
        jsonSchema.oneOf = [
          { required: ['path', 'responsibility'], not: { required: ['siblings'] } },
          { required: ['siblings'], not: { anyOf: [{ required: ['path'] }, { required: ['responsibility'] }] } },
        ];
      }
    },
  });
  return { ...schema, title: 'Plumbline architecture file', $id: SCHEMA_URL };
}

/** The first problem in `error` (an unknown key first: a typo also leaves the key it meant missing), as one sentence naming the field ("rules[0].severity" must be error or warn). */
export function describeIssue(error: z.ZodError): string {
  const issue = error.issues.find((i) => i.code === 'unrecognized_keys') ?? error.issues[0]!;
  const where = issue.path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`)).join('').replace(/^\./, '');
  if (issue.code === 'unrecognized_keys') {
    const key = issue.keys[0]!;
    const known = Object.keys(schemaAt(issue.path).shape);
    const guess = closest(key, known);
    return `unknown key "${key}"${where ? ` in ${where}` : ''}; `
      + (guess ? `did you mean "${guess}"?` : 'if a newer Plumbline added it, upgrade Plumbline');
  }
  return where ? `"${where}" ${issue.message}` : issue.message;
}

/** The mapping that a path in the file (`["layers", 0, "siblings", 1]`) points into, for its known keys. */
function schemaAt(at: PropertyKey[]): { shape: object } {
  if (at[0] === 'rules') return rule;
  if (at[0] === 'groups') return at.length > 2 ? schemaAt(at.slice(2)) : group;
  if (at[0] === 'layers') return at.includes('siblings') ? layerPath : layer;
  return architectureSchema;
}

/** The known key within two edits of `key`, if any. */
function closest(key: string, known: string[]): string | undefined {
  let best: string | undefined;
  let bestDistance = 3;
  for (const candidate of known) {
    const d = distance(key.toLowerCase(), candidate.toLowerCase());
    if (d < bestDistance) [best, bestDistance] = [candidate, d];
  }
  return best;
}

/** Levenshtein distance. */
function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length]!;
}
