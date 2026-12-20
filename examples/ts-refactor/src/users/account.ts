import { newId } from '../shared/ids';

export interface User {
  id: string;
  email: string;
  createdAt: Date;
}

export function createAccount(email: string): User {
  const address = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)) throw new Error(`Not an email address: ${email}`);
  return { id: newId('usr'), email: address, createdAt: new Date() };
}
