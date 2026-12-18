import { total } from '../domain/cart.js';

export async function checkout(items) {
  const { send } = await import('../infra/mailer.mjs');
  return send(total(items));
}
