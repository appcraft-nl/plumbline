import type { Parcel } from './parcels';
import { parcelRate } from './rates';

export function manifestTotal(parcels: Parcel[]): number {
  return parcels.reduce((sum, parcel) => sum + parcelRate(parcel.postcode, parcel.grams), 0);
}

export const manifestLines = (parcels: Parcel[]) => parcels.map((p) => `${p.id}\t${p.postcode}\t${p.grams} g`);
