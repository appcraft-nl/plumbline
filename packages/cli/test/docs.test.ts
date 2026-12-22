// The architecture reference and the skill describe the fix techniques for people and agents.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TECHNIQUES } from '@plumbline/core';
import { repo } from './helpers.js';

const read = (path: string) => readFileSync(join(repo, path), 'utf8');

describe('the docs', () => {
  it('explain each technique a fix can use, and the io key', () => {
    const architecture = read('docs/architecture.md');
    for (const technique of TECHNIQUES) expect(architecture, technique).toContain(`| \`${technique}\` |`);
    expect(architecture).toMatch(/^io: .*# optional/m);
  });

  it('tell the skill to start the fix from its technique and to ask about a design decision', () => {
    const check = read('skill/plumbline/check.md');
    expect(check).toContain('`technique`');
    expect(check).toContain('`design-decision`');
    expect(check).toContain('`confidence`');
  });

  it('give the same project instructions in the guide and the init skill, with where to put a new file', () => {
    const snippet = (path: string) => /```markdown\n([\s\S]*?)```/.exec(read(path))?.[1];
    const guide = snippet('docs/coding-agents.md');
    expect(guide).toMatch(/Before creating a file, .*`responsibility`/s);
    expect(snippet('skill/plumbline/init.md')).toBe(guide);
  });
});
