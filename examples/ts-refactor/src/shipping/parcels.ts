import { MAX_GRAMS } from './rates';

export interface Parcel {
  id: string;
  postcode: string;
  grams: number;
  contents: string[];
}

export function packParcel(id: string, postcode: string, items: { name: string; grams: number }[]): Parcel {
  const grams = items.reduce((sum, item) => sum + item.grams, 0);
  if (grams > MAX_GRAMS) throw new Error(`Split the order: ${grams} g is over the limit`);
  return { id, postcode, grams, contents: items.map((item) => item.name) };
}
