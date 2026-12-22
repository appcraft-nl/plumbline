// The project instructions that docs/coding-agents.md tells people to add to AGENTS.md or CLAUDE.md, for runs that
// measure whether they help (`--snippet`). Taken from the guide itself, so what is measured is what people copy.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repo } from './eval-scenarios.mjs';

export function readSnippet() {
  const text = /```markdown\n([\s\S]*?)```/.exec(readFileSync(join(repo, 'docs/coding-agents.md'), 'utf8'))?.[1];
  if (!text) throw new Error('docs/coding-agents.md no longer has the project instructions in a ```markdown block');
  // The variant names the text, since runs with another text are not comparable.
  return { text, variant: `snippet-${createHash('sha256').update(text).digest('hex').slice(0, 7)}` };
}
