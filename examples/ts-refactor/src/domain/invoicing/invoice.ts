import { roundCents } from '../../app/format';

export interface InvoiceLine {
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface Invoice {
  patientId: string;
  month: string;
  lines: InvoiceLine[];
  vatRate: number;
}

export function subtotal(invoice: Invoice): number {
  return roundCents(invoice.lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0));
}

export function vat(invoice: Invoice): number {
  return roundCents(subtotal(invoice) * invoice.vatRate);
}

export const total = (invoice: Invoice) => roundCents(subtotal(invoice) + vat(invoice));
