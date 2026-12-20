export function cardBrand(cardNumber: string): string {
  if (/^4/.test(cardNumber)) return 'Visa';
  if (/^5[1-5]/.test(cardNumber)) return 'Mastercard';
  if (/^3[47]/.test(cardNumber)) return 'Amex';
  return 'Card';
}

export const maskCardNumber = (cardNumber: string) => `•••• ${cardNumber.replace(/\s/g, '').slice(-4)}`;
