import type { Order } from '../domain/order';
import { appendFileSync } from 'node:fs';

export async function saveOrder(order: Order) {
  return order.id;
}
export function audit(message: string) {
  appendFileSync('audit.log', `${message}\n`);
}
