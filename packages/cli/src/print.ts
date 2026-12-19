// Terminal output: colours (off when not a TTY or with NO_COLOR) and how a violation is printed.
import { formatEdge, type Lookalike, type Violation } from '@plumbline/core';

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: number) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
export const red = paint(31);
export const green = paint(32);
export const yellow = paint(33);
export const dim = paint(2);
export const bold = paint(1);

export function printViolation(v: Violation) {
  const out = console.log;
  const tag = v.severity === 'error' ? red('error') : yellow('warn ');
  out(`${tag} ${v.message}${v.origin ? dim(` (${v.origin})`) : ''}`);
  if (v.reason) out(`      ${dim(v.reason)}`);
  if (v.loop) out(`      ${dim(`loop: ${v.loop.join(' → ')}`)}`);
  for (const e of v.breakAt?.flatMap((b) => b.edges) ?? []) out(`      ${yellow('break here:')} ${dim(formatEdge(e))}`);
  out(`      ${green('fix:')} ${v.fix}`);
  if (v.avoid.length) out(`      ${yellow('not a fix:')} ${v.avoid.join('; ')}`);
  for (const e of v.edges.slice(0, 5)) out(`      ${dim(formatEdge(e))}`);
  if (v.edges.length > 5) out(`      ${dim(`...and ${v.edges.length - 5} more`)}`);
}

export function printLookalike(l: Lookalike) {
  const out = console.log;
  out(`${yellow('warn ')} ${l.message}${l.origin ? dim(` (${l.origin})`) : ''}`);
  out(`      ${green('fix:')} ${l.fix}`);
  for (const e of l.edges.slice(0, 5)) out(`      ${dim(formatEdge(e))}`);
  if (l.edges.length > 5) out(`      ${dim(`...and ${l.edges.length - 5} more`)}`);
}
