import { checkout } from '../payments/checkout';
import { createAccount } from '../users/account';
import { savePaymentMethod } from '../users/payment-method';
import { profileFor } from '../users/profile';

export function signUp(email: string, displayName: string, cardNumber: string, token: string) {
  const user = createAccount(email);
  const profile = profileFor(user, displayName);
  const method = savePaymentMethod(user.id, cardNumber, token);
  return { user, profile, method };
}

export const payDeposit = (userId: string) => checkout(userId, 25);
