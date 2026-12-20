import { defaultPaymentMethod } from '../users/payment-method';

export interface Charge {
  userId: string;
  amount: number;
  token: string;
  description: string;
}

export function checkout(userId: string, amount: number): Charge {
  const method = defaultPaymentMethod(userId);
  if (!method) throw new Error('Add a payment method first');
  return { userId, amount, token: method.token, description: `Charged to ${method.label}` };
}
