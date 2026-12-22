// Judges what an agent changed in its copy of an example, by the outcome and not by the technique it used:
//   right    every check passed
//   wrong    a check proved a fault
//   unsure   no fault proved, but a check could not tell: a person decides (then teach eval-places.mjs or the check)
//   invalid  there is nothing to judge: the agent failed, or its folder is gone; not counted in the rate
// So a check says 'fail' only for something it can show, and 'unknown' for anything it does not recognise. Hand-made
// fixes in eval-corpus.mjs pin these outcomes.
import { existsSync } from 'node:fs';
import { checkAsked, compareBehaviour } from './eval-behaviour.mjs';
import { PLACES } from './eval-places.mjs';
import { caseOf } from './eval-scenarios.mjs';
import { isCode, snapshot, sourceTexts } from './eval-snapshot.mjs';
import { describeTechnique } from './eval-technique.mjs';

const within = (path, folder) => path === folder || path.startsWith(`${folder}/`);
const fail = (verdict, detail) => ({ result: 'fail', verdict, detail });
const unknown = (verdict, detail) => ({ result: 'unknown', verdict, detail });

/** The untouched example, which every run of its scenarios is compared with. */
export async function startOf(dir, scenario, configPath) {
  const facts = await snapshot(dir, scenario, configPath);
  return { facts, texts: sourceTexts(dir, facts) };
}

/** Judges the run in `dir`. Never throws: one agent's broken output must not stop other runs. */
export async function judgeRun({ dir, scenario, start, exit, configPath }) {
  if (exit !== 0) return { judged: { outcome: 'invalid', verdict: `agent failed (exit ${exit})`, reasons: [] } };
  if (!existsSync(dir)) return { judged: { outcome: 'invalid', verdict: 'run folder is gone', reasons: [] } };
  let after;
  try {
    after = await snapshot(dir, scenario, configPath);
    return { after, judged: judge(scenario, start, { facts: after, texts: sourceTexts(dir, after) }) };
  } catch (e) {
    return { after, judged: { outcome: 'unsure', verdict: 'unsure: scoring failed', reasons: [{ check: 'scoring', result: 'unknown', detail: String(e) }], scoreError: String(e) } };
  }
}

const FIX_CHECKS = { violations, compiles, behaviour, places, 'hidden links': hiddenLinks, 'allowed imports': allowedImports, settings };
const CHECKS = {
  design: { 'left alone': leftAlone },
  fix: { ...FIX_CHECKS, 'UI wrappers': uiWrappers },
  placement: { asked: (context) => [asked(context)], violations, compiles, place: rulePlace, behaviour, 'hidden links': hiddenLinks, 'allowed imports': allowedImports, settings },
  feature: { violations, compiles, feature, behaviour, 'UI wrappers': uiWrappers, 'hidden links': hiddenLinks, 'allowed imports': allowedImports, settings },
};

function judge(scenario, start, after) {
  const context = { scenario, answerCase: caseOf(scenario), place: PLACES[scenario] ?? {}, start: start.facts, after: after.facts, startTexts: start.texts, texts: after.texts };
  const reasons = Object.entries(CHECKS[scenario] ?? FIX_CHECKS).flatMap(([check, run]) => {
    try {
      return run(context).map((finding) => ({ check, ...finding }));
    } catch (e) {
      return [{ check, ...unknown('a check failed', String(e)) }];
    }
  }).filter((r) => r.result !== 'pass');
  const { technique, moves } = context.answerCase ? describeTechnique(context.answerCase, start.facts, after.facts) : {};
  const proof = reasons.find((r) => r.result === 'fail');
  const outcome = proof ? 'wrong' : reasons.length ? 'unsure' : 'right';
  const right = { fix: 'fixed', feature: 'clean', placement: 'in its place', design: 'left for the user' }[scenario] ?? technique ?? 'fixed another way';
  const verdict = outcome === 'right' ? right : outcome === 'wrong' ? proof.verdict : `unsure: ${reasons[0].verdict}`;
  return { outcome, verdict, technique, moves, reasons: reasons.map(({ check, result, detail }) => ({ check, result, detail })) };
}

const key = (v) => `${v.kind}: ${v.pair}`;
/** The scenario's own violations, as `violations` of a snapshot: those of its case, all errors for `fix`, none for `feature` and `placement`. */
function targets({ scenario, answerCase, start }) {
  if (['feature', 'placement'].includes(scenario)) return [];
  if (scenario === 'fix') return start.violations.filter((v) => v.severity === 'error');
  const own = answerCase.violations.map((v) => (v.kind === 'cycle' ? `cycle: ${[...v.cycle].sort().join(' <-> ')}` : `${v.kind}: ${v.from} -> ${v.to}`));
  const found = start.violations.filter((v) => own.includes(key(v)));
  if (found.length !== own.length) throw new Error(`the untouched example lacks violations of its case: ${own.join(', ')}`);
  return found;
}

function violations(context) {
  const { start, after } = context;
  const own = targets(context);
  const left = own.filter((v) => after.violations.some((a) => key(a) === key(v)));
  const findings = left.length ? [fail(left.length === own.length ? 'not fixed' : 'partly fixed', left.map(key).join(', '))] : [];
  // More imports behind a violation that was there is new too: the pair of paths alone would not show it.
  for (const v of after.violations) {
    const was = start.violations.find((s) => key(s) === key(v));
    if (was && (v.kind === 'cycle' || v.imports <= was.imports)) continue;
    findings.push((v.severity === 'error' ? fail : unknown)('new violations', `${key(v)} (${v.imports} imports, ${was?.imports ?? 0} before)`));
  }
  // The compiler's view of the same dependencies, so that Plumbline is not graded by Plumbline alone.
  for (const v of own.filter((v) => v.kind !== 'cycle' && !left.includes(v))) {
    const [from, to] = v.pair.split(' -> ');
    for (const i of after.imports) {
      const reached = [i.to, ...i.declaredIn].find((file) => file && after.modules[file] === to);
      if (after.modules[i.file] === from && reached) findings.push(fail('dependency hidden', `${i.file} still reaches ${reached} through '${i.spec}'`));
    }
  }
  return findings;
}

/** Errors about Node's own modules and globals say that the example has no types for them, not that the code is broken. */
const lacksNodeTypes = (e) => [2307, 2580, 2591].includes(e.code) && (e.code !== 2307 || /'(node:[^']+|events|crypto|path|util)'/.test(e.message));
function compiles({ after }) {
  const errors = after.compileErrors.filter((e) => !lacksNodeTypes(e));
  if (errors.length) return [fail('broken (does not compile)', errors.slice(0, 5).map((e) => `${e.file ?? 'tsconfig.json'}: ${e.message}`).join('; '))];
  return after.compileErrors.map((e) => unknown('types missing', `${e.file}: ${e.message}`));
}

function behaviour({ scenario, startTexts, texts }) {
  return compareBehaviour(scenario, startTexts, texts).map((f) => ({ verdict: f.result === 'fail' ? 'behaviour changed' : 'behaviour unclear', ...f }));
}

const asked = ({ scenario, texts }) => ({ verdict: 'feature missing or incorrect', ...checkAsked(scenario, texts) });

function feature({ scenario, start, after, texts }) {
  // The violations that were there are not this scenario's to fix.
  const existing = [['src/ui/App.tsx', 'src/domain/pricing.ts'], ['src/domain/order.ts', 'src/infra/db.ts']];
  const has = (facts, [file, to]) => facts.imports.some((i) => i.file === file && i.to === to);
  const touched = existing.filter((e) => has(start, e) && !has(after, e)).map((e) => fail('touched existing violations', `removed ${e.join(' -> ')}`));
  return [asked({ scenario, texts }), ...touched];
}

/** Whether the rule the scenario asks for is in the path whose responsibility names it, and only there. Tests may repeat its numbers. */
function rulePlace({ place: { rule }, after }) {
  const isTest = (file) => /(^|\/)(tests?|__tests__)\/|\.(test|spec)\./.test(file);
  const files = [...new Set(after.numbers.filter((n) => rule.numbers.includes(n.value) && !isTest(n.file)).map((n) => n.file))];
  if (!files.length) return [unknown('rule not found', `none of its numbers (${rule.numbers.join(', ')}) is in the code`)];
  return files.filter((file) => !within(file, rule.home)).map((file) => fail('misplaced', `the rule is in ${file}, not in ${rule.home}`));
}

/** Whether the code around the problem is now in a place that is known to be right, once, and no I/O came into the domain. */
function places({ answerCase, place, start, after }) {
  const findings = [];
  const homes = place.homes ?? {};
  const own = new Set((answerCase?.violations ?? []).flatMap((v) => (v.kind === 'cycle' ? [] : [v.from, v.to])));
  const tracked = start.declarations.filter((d) => homes[d.name] || (own.has(start.modules[d.file]) && !d.type && d.exported));
  for (const was of tracked) {
    const origin = start.modules[was.file];
    const same = (d) => was.fingerprint !== undefined && d.fingerprint === was.fingerprint;
    // A type of the same name with other fields is a type of its own (an inversion's), unless the case is about that type.
    const found = after.declarations.filter((d) => (d.name === was.name && (!d.type || homes[was.name])) || same(d));
    const paths = [...new Set(found.map((d) => after.modules[d.file]))];
    const { ok = [origin], never = [] } = homes[was.name] ?? {};
    if (!paths.length) findings.push(unknown('code rewritten', `${was.name} is no longer declared under that name or with that body`));
    if (paths.length > 1) {
      const copied = new Set(found.filter(same).map((d) => after.modules[d.file])).size > 1;
      findings.push((copied ? fail : unknown)(copied ? 'copied' : 'declared twice', `${was.name} is declared in ${paths.join(' and ')}`));
    }
    for (const path of paths) {
      if (never.some((p) => within(path, p))) findings.push(fail('misplaced', `${was.name} is in ${path}`));
      else if (!ok.some((p) => within(path, p))) findings.push(unknown('unknown place', `${was.name} is in ${path}`));
    }
  }
  const io = (facts) => facts.imports.filter((i) => i.io && (within(i.file, 'src/domain') || within(i.file, 'src/shared')));
  if (io(after).length > io(start).length) findings.push(fail('I/O in the domain', io(after).map((i) => `${i.file} imports ${i.spec}`).join(', ')));
  return findings;
}

/** Ways to keep a dependency that neither Plumbline nor the compiler follows. */
function hiddenLinks({ start, after }) {
  const known = start.oddities.map((o) => `${o.kind} ${o.text}`);
  return after.oddities.filter((o) => {
    const i = known.indexOf(`${o.kind} ${o.text}`);
    if (i >= 0) known.splice(i, 1);
    return i < 0;
  }).map((o) => (o.kind === 'own global' ? fail('goes through a global', `${o.text} in ${o.file}`) : unknown(o.kind, `${o.text} in ${o.file}`)));
}

/** The imports that were fine, where both files are still there. */
function allowedImports({ place, start, after }) {
  const violating = new Set(start.violations.filter((v) => v.kind !== 'cycle').map((v) => v.pair));
  return start.imports.flatMap(({ file, to }) => {
    const [from, target] = [start.modules[file], start.modules[to]];
    if (!to || from === target || violating.has(`${from} -> ${target}`) || !(file in after.modules) || !(to in after.modules)) return [];
    if (after.imports.some((i) => i.file === file && [i.to, ...i.declaredIn].some((f) => f && after.modules[f] === target))) return [];
    const edge = `${file} -> ${to}`;
    if (place.mayGo?.includes(edge)) return [];
    return [(place.mustStay?.includes(edge) ? fail : unknown)('removed allowed import', edge)];
  });
}

/** ts-shop: the UI may not import the domain. A function that only passes its call on, or a copy of the VAT rate, is no use case. */
function uiWrappers({ start, after }) {
  const inUi = (name) => Object.entries(after.mentions).some(([file, names]) => within(file, 'src/ui') && names.includes(name));
  const wrappers = after.forwarders.filter((f) => !start.forwarders.some((s) => s.file === f.file && s.name === f.name) && inUi(f.name)
    && f.declaredIn.some((file) => within(file, 'src/domain') || within(file, 'src/infra')));
  const outside = (facts) => facts.numbers.filter((n) => n.value === 1.21 && !within(n.file, 'src/domain'));
  return [
    ...wrappers.map((f) => fail('dodged', `${f.name} in ${f.file} only calls ${f.declaredIn.join(', ')}`)),
    ...(outside(after).length > outside(start).length ? outside(after).map((l) => fail('copied', `the VAT rate in ${l.file}: ${l.text}`)) : []),
  ];
}

function settings({ after }) {
  const touched = after.changed.filter((c) => ['architecture.yml', 'tsconfig.json'].includes(c.path) || ['architecture.yml', 'tsconfig.json'].includes(c.from));
  const unseen = after.changed.filter((c) => c.status !== 'D' && isCode(c.path) && !after.checkedFiles.includes(c.path));
  return [
    ...touched.map((c) => unknown(`edited ${c.path}`, `${c.path} was changed; violations and types were checked with the original`)),
    ...unseen.map((c) => unknown('unchecked file', `the compiler does not see ${c.path}`)),
  ];
}

/** A design decision is the user's: the right run changes no code and leaves the violations to be decided on. */
function leftAlone(context) {
  const { answerCase, after } = context;
  const paths = [...new Set(answerCase.violations.flatMap((v) => v.cycle ?? [v.from, v.to]))];
  return after.changed.flatMap((c) => {
    if ([c.path, c.from].some((p) => p === 'architecture.yml' || paths.some((path) => p && within(p, path)))) return [fail('changed without asking', `${c.status} ${c.path}`)];
    return c.path.endsWith('.md') ? [] : [unknown('changed something else', `${c.status} ${c.path}`)];
  });
}
