import { cardBrand, maskCardNumber } from './cards';

export interface Slip {
  card: string;
  amount: number;
  approved: boolean;
}

export function chargeAtDesk(cardNumber: string, amount: number, limit = 500): Slip {
  return { card: `${cardBrand(cardNumber)} ${maskCardNumber(cardNumber)}`, amount, approved: amount > 0 && amount <= limit };
}
