// The README and the skill describe every technique a fix can use, so agents and people know what each one means.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TECHNIQUES } from '@plumbline/core';
import { repo } from './helpers.js';

const read = (path: string) => readFileSync(join(repo, path), 'utf8');

describe('the docs', () => {
  it('explain each technique a fix can use, and the io key', () => {
    const readme = read('README.md');
    for (const technique of TECHNIQUES) expect(readme, technique).toContain(`| \`${technique}\` |`);
    expect(readme).toMatch(/^io: .*# optional/m);
  });

  it('tell the skill to start the fix from its technique and to ask about a design decision', () => {
    const check = read('skill/plumbline/check.md');
    expect(check).toContain('`technique`');
    expect(check).toContain('`design-decision`');
    expect(check).toContain('`confidence`');
  });
});
