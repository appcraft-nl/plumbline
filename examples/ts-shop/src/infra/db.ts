import type { Order } from '../domain/order';

export async function saveOrder(order: Order) {
  return order.id;
}
export function audit(message: string) {
  console.log(message);
}
