import { Order } from '../domain/order';
import { saveOrder } from '../infra/db';

export async function checkout(cartId: string) {
  const order = new Order(cartId);
  const { sendReceipt } = await import('../infra/mailer');
  await saveOrder(order);
  await sendReceipt(order);
}
