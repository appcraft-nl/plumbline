// Names how a run dealt with a case ("demoted + inverted"). Only a label to read results by: whether the run is right
// is decided in eval-judge.mjs without it, so a wrong label costs nothing but a wrong word.

const LABELS = { type: 'type moved', move: 'moved', demote: 'demoted', escalate: 'escalated', copy: 'copied', elsewhere: 'moved elsewhere', invert: 'inverted' };

/** The techniques used on a case's dependencies, and the moves they were read from. */
export function describeTechnique(answerCase, start, after) {
  const moves = new Set();
  const techniques = new Set();
  const paths = (facts, name) => [...new Set(facts.declarations.filter((d) => d.name === name).map((d) => facts.modules[d.file]))];
  const deps = answerCase.violations.filter((v) => v.kind !== 'cycle');
  const layer = (path) => after.layers[path] ?? start.layers[path] ?? -1;
  const ends = deps.flatMap((v) => [layer(v.from), layer(v.to)]);
  const direction = (to, from) => (to === from ? 'move' : layer(to) > Math.max(...ends) ? 'demote' : layer(to) >= 0 && layer(to) < Math.min(...ends) ? 'escalate' : 'elsewhere');
  const note = (technique, text) => { techniques.add(LABELS[technique]); moves.add(text); };

  for (const v of deps) {
    const importers = new Set(v.edges.map((e) => e.at.split(':')[0]));
    let moved = false;
    for (const edge of v.edges) for (const name of edge.names) {
      const was = paths(start, name);
      const now = paths(after, name);
      for (const to of now.filter((p) => !was.includes(p))) {
        moved = true;
        const technique = now.some((p) => was.includes(p)) ? 'copy' : direction(to, v.from);
        note(technique === 'move' && edge.types?.includes(name) ? 'type' : technique, `${name} ${LABELS[technique]} to ${to}`);
      }
      if (!now.length) moves.add(`${name} gone`);
    }
    // The importer's own code, when it went somewhere else.
    const own = start.declarations.filter((d) => importers.has(d.file) && !d.type).map((d) => d.name);
    for (const name of own) for (const to of paths(after, name)) {
      if (to === v.from) continue;
      moved = true;
      note(direction(to, v.to) === 'move' ? 'move' : direction(to, v.from), `${name} went to ${to}`);
    }
    const known = new Set(start.signatures.map((s) => s.text));
    const declared = after.signatures.filter((s) => after.modules[s.file] === v.from && !known.has(s.text));
    if (moved) continue;
    if (declared.length) {
      note('invert', `declared ${declared.map((s) => `${s.text} in ${s.file}`).join('; ')}`);
      continue;
    }
    // The call lifted: the importer no longer mentions a name, and a path at or above both newly does.
    for (const name of new Set(v.edges.flatMap((e) => e.names))) {
      const mentionedIn = (facts) => Object.keys(facts.mentions).filter((file) => facts.mentions[file].includes(name));
      const lifted = mentionedIn(after).filter((file) => !mentionedIn(start).includes(file)).map((file) => after.modules[file]).filter((p) => p !== v.from && layer(p) >= 0 && layer(p) <= Math.min(...ends));
      if (lifted.length && !mentionedIn(after).some((file) => after.modules[file] === v.from)) note('escalate', `call of ${name} lifted to ${[...new Set(lifted)].join(', ')}`);
    }
  }
  return { technique: [...techniques].join(' + ') || undefined, moves: [...moves] };
}
