import { cardBrand, maskCardNumber } from '../payments/cards';

export interface PaymentMethod {
  userId: string;
  label: string;
  token: string;
}

const saved = new Map<string, PaymentMethod>();

export function savePaymentMethod(userId: string, cardNumber: string, token: string): PaymentMethod {
  const method = { userId, label: `${cardBrand(cardNumber)} ${maskCardNumber(cardNumber)}`, token };
  saved.set(userId, method);
  return method;
}

export const defaultPaymentMethod = (userId: string) => saved.get(userId);
