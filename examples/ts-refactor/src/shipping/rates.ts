export const MAX_GRAMS = 10_000;

const REMOTE = /^(17|18|19|97|98|99)/;

export function parcelRate(postcode: string, grams: number): number {
  if (grams > MAX_GRAMS) throw new Error(`A parcel can weigh at most ${MAX_GRAMS} g`);
  const base = grams <= 500 ? 4.1 : grams <= 2000 ? 6.95 : 13.5;
  return REMOTE.test(postcode) ? base + 3 : base;
}
