// Counting the outcomes of eval-judge.mjs. An unsure run may turn out either way, so a rate is a range until a person
// has looked: two batches differ only when their ranges do not overlap.

/** How often each value occurs in a list. */
export function tally(list) {
  const counts = {};
  for (const item of list) counts[item] = (counts[item] ?? 0) + 1;
  return counts;
}

/** "8/10", or "8–9/10" with an unsure run; runs that could not be judged are left out of the total. */
export function rate({ right = 0, wrong = 0, unsure = 0 }) {
  return `${right}${unsure ? `–${right + unsure}` : ''}/${right + wrong + unsure}`;
}
