// Scores Plumbline's fix choices on examples/ts-refactor against its answer key, examples/ts-refactor.expected.json:
// one planted case per signal the choice goes by, each with the technique and target that fix it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildModuleGraph, checkGraph, chooseFix, type Violation } from '@plumbline/core';
import { openProject } from '../src/index.js';
import { example, repo } from './helpers.js';

interface KeyViolation { kind: 'layer' | 'rule' | 'cycle'; from?: string; to?: string; cycle?: string[] }
interface KeyCase {
  id: string;
  technique: string;
  target: string | null;
  acceptableTargets?: string[];
  confidence: string;
  alternatives: string[];
  wrongTargets?: string[];
  violations: KeyViolation[];
}
interface Key { cases: KeyCase[]; controls: { at: string; to: string }[] }

const key: Key = JSON.parse(readFileSync(`${repo}/examples/ts-refactor.expected.json`, 'utf8'));
const project = await openProject(example('ts-refactor'));
const graph = buildModuleGraph(project);
const violations = checkGraph(graph, project.config);

const id = (v: KeyViolation | Violation) => (v.kind === 'cycle' ? `cycle ${[...v.cycle!].sort().join(' ')}` : `${v.kind} ${v.from} -> ${v.to}`);
const caseOf = new Map(key.cases.flatMap((c) => c.violations.map((v) => [id(v), c] as const)));
const verdict = (v: Violation) => chooseFix(graph, project.config, v);

describe('ts-refactor example, scored against its answer key', () => {
  it('reports exactly the planted violations, each in one case', () => {
    expect(violations.map(id).sort()).toEqual([...caseOf.keys()].sort());
  });

  it('keeps the allowed imports the key names', () => {
    const edges = new Set(project.edges().map((e) => `${e.from}:${e.line} ${e.to}`));
    for (const { at, to } of key.controls) expect(edges, at).toContain(`${at} ${to}`);
  });

  for (const c of key.cases) {
    it(`chooses ${c.technique} for case ${c.id}`, () => {
      const deps = violations.filter((v) => v.kind !== 'cycle' && caseOf.get(id(v)) === c);
      const verdicts = deps.map((v) => ({ v, choice: verdict(v)! }));
      for (const { v, choice } of verdicts) expect(choice, id(v)).toBeDefined();
      const right = [c.technique, ...c.alternatives];
      const targets = c.acceptableTargets ?? (c.target ? [c.target] : []);
      const hits = verdicts.filter(({ choice }) => right.includes(choice.technique) && (!targets.length || targets.includes(choice.target!)));
      expect(hits.map(({ v, choice }) => `${id(v)}: ${choice.technique} into ${choice.target}`), JSON.stringify(verdicts.map(({ v, choice }) => [id(v), choice.technique, choice.target]))).not.toEqual([]);
      if (deps.length === 1 && verdicts[0]!.choice.technique === c.technique) expect(verdicts[0]!.choice.confidence).toBe(c.confidence);
      const wrong = (c.wrongTargets ?? []).map((t) => t.split(' ')[0]);
      for (const { v, choice } of verdicts) {
        for (const n of choice.names) {
          if (!n.target) continue;
          expect(/[*?[{]/.test(n.target), `${id(v)} targets ${n.target}`).toBe(false);
          expect(wrong, `${id(v)} targets ${n.target}`).not.toContain(n.target);
        }
      }
    });
  }

  it('tells a cycle\'s causes to keep its other imports only when it has allowed ones', () => {
    for (const cycle of violations.filter((v) => v.causedBy)) {
      const hasAllowed = cycle.fix.includes("Keep the cycle's other imports");
      for (const ref of cycle.causedBy!) {
        const cause = violations.find((v) => v.kind === ref.kind && v.from === ref.from && v.to === ref.to)!;
        expect(cause.fix.includes("keep the cycle's other imports"), id(cause)).toBe(hasAllowed);
      }
    }
  });
});
