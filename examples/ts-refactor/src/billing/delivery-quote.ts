import { parcelRate } from '../shipping/rates';
import { HANDLING_FEE } from './tariffs';

export interface DeliveryQuote {
  postcode: string;
  grams: number;
  price: number;
}

export function quoteDelivery(postcode: string, grams: number): DeliveryQuote {
  return { postcode, grams, price: parcelRate(postcode, grams) + HANDLING_FEE };
}
