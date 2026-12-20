import { lineFor } from '../billing/invoices';
import { labelFor } from '../shipping/dispatch';
import type { Parcel } from '../shipping/parcels';

export function shipPrescription(parcel: Parcel, tariffCode: string) {
  return { line: lineFor(tariffCode, 1), label: labelFor(parcel) };
}
