import { quoteDelivery } from '../billing/delivery-quote';
import type { Parcel } from './parcels';

export interface Label {
  parcelId: string;
  postcode: string;
  postage: string;
}

export function labelFor(parcel: Parcel): Label {
  const quote = quoteDelivery(parcel.postcode, parcel.grams);
  return { parcelId: parcel.id, postcode: parcel.postcode, postage: `€${quote.price.toFixed(2)}` };
}
