import { total, type Invoice } from '../domain/invoicing/invoice';

export function monthlyTotals(invoices: Invoice[], month: string): Map<string, number> {
  const totals = new Map<string, number>();
  for (const invoice of invoices.filter((i) => i.month === month)) {
    totals.set(invoice.patientId, (totals.get(invoice.patientId) ?? 0) + total(invoice));
  }
  return totals;
}
