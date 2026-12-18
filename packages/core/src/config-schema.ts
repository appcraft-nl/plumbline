// The architecture file's format, defined once: parseConfig() validates with it, and the JSON Schema that editors use
// for completion and inline errors (architecture.schema.json, `pnpm schema`) is generated from it.
import { z } from 'zod/v4';

/** The format version this Plumbline reads. Raise it only for a change older versions would misread. */
export const FORMAT_VERSION = 1;

/** Where editors find the schema (`# yaml-language-server: $schema=...` at the top of the file). */
export const SCHEMA_URL = 'https://raw.githubusercontent.com/appcraft-nl/plumbline/main/packages/core/architecture.schema.json';

const path = z.string({ error: 'must be a path or glob' });
const paths = z.union([path, z.array(path)], { error: 'must be a path or a list of paths' });
const severity = z.enum(['error', 'warn'], { error: 'must be error or warn' });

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
  layers: z.array(paths, { error: 'must be a list' }).optional()
    .describe('Top to bottom, as paths or globs: code may depend only on layers below it. A nested list is one layer of siblings that must not depend on each other.'),
  rules: z.array(rule, { error: 'must be a list' }).optional().describe('Dependencies to deny or allow between paths.'),
  cycles: z.enum(['error', 'warn', 'off'], { error: 'must be error, warn or off' }).optional()
    .describe('How dependency cycles between paths are reported; defaults to warn.'),
}, { error: 'the architecture file must be a mapping' });

export type ArchitectureFile = z.infer<typeof architectureSchema>;

/** The JSON Schema for the architecture file, as shipped in architecture.schema.json. */
export function architectureJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(architectureSchema) as {
    properties: { rules: { items: Record<string, unknown> } };
  } & Record<string, unknown>;
  // A rule needs deny or allow: checked in code, stated here so editors flag it too.
  schema.properties.rules.items.anyOf = [{ required: ['deny'] }, { required: ['allow'] }];
  return { ...schema, title: 'Plumbline architecture file', $id: SCHEMA_URL };
}

/** The first problem in `error`, as one sentence naming the field ("rules[0].severity" must be error or warn). */
export function describeIssue(error: z.ZodError): string {
  const issue = error.issues[0]!;
  const where = issue.path.map((p) => (typeof p === 'number' ? `[${p}]` : `.${String(p)}`)).join('').replace(/^\./, '');
  if (issue.code === 'unrecognized_keys') {
    const key = issue.keys[0]!;
    const known = Object.keys((where ? rule : architectureSchema).shape);
    const guess = closest(key, known);
    return `unknown key "${key}"${where ? ` in ${where}` : ''}${guess ? `; did you mean "${guess}"?` : ''}`;
  }
  return where ? `"${where}" ${issue.message}` : issue.message;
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
