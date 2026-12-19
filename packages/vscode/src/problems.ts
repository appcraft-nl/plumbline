// Violations as problems at the imports behind them, for the Problems panel. No `vscode` import, so it can be
// unit-tested; diagnostics.ts turns these into VS Code diagnostics.
import type { Lookalike, Severity, Violation } from '@plumbline/core';

/** One import to flag: where it is, what it imports, and what to tell. */
export interface ImportProblem {
  /** The importing file, relative to the root. */
  file: string;
  /** 1-based. */
  line: number;
  specifier: string;
  /** The imported file, relative to the root. */
  target: string;
  /** For a look-alike: the file it looks like a copy of. */
  original?: string;
  severity: Severity;
  kind: Violation['kind'] | 'lookalike';
  message: string;
}

/**
 * A problem per import behind each violation. For a cycle, only the imports to remove to break it (`breakAt`): the
 * others may stay, and flagging every import in the loop would bury the ones that matter.
 */
export function importProblems(violations: readonly Violation[]): ImportProblem[] {
  return violations.flatMap((v) => {
    const avoid = v.avoid.length ? `Not a fix: ${v.avoid.join('; ')}.` : undefined;
    const message = [v.message, v.reason, `Fix: ${v.fix}`, avoid].filter(Boolean).join('\n');
    const edges = v.kind === 'cycle' ? (v.breakAt ?? []).flatMap((b) => b.edges) : v.edges;
    return edges.map((e) => ({ file: e.from, line: e.line, specifier: e.specifier, target: e.to, severity: v.severity, kind: v.kind, message }));
  });
}

/** A warning per import of a look-alike: the copy may stand in for a file the importer may not import. */
export function lookalikeProblems(lookalikes: readonly Lookalike[]): ImportProblem[] {
  return lookalikes.flatMap((l) => l.edges.map((e) => ({
    file: e.from, line: e.line, specifier: e.specifier, target: e.to, original: l.original,
    severity: l.severity, kind: 'lookalike' as const, message: `${l.message}\nFix: ${l.fix}`,
  })));
}

/** The columns [start, end) of `specifier` in an import's line; the line without its indentation if it isn't there. */
export function specifierColumns(lineText: string, specifier: string): [number, number] {
  const at = specifier ? lineText.indexOf(specifier) : -1;
  if (at !== -1) return [at, at + specifier.length];
  const indent = lineText.length - lineText.trimStart().length;
  return [Math.min(indent, lineText.length), lineText.length];
}
