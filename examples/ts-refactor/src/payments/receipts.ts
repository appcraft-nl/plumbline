import type { Charge } from './checkout';

export function receiptText(charge: Charge, at = new Date()): string {
  return [`Receipt ${at.toISOString().slice(0, 10)}`, `Amount: €${charge.amount.toFixed(2)}`, charge.description].join('\n');
}
