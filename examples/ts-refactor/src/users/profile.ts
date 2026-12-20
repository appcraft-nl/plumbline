import type { User } from './account';

export interface Profile {
  userId: string;
  displayName: string;
  phone?: string;
}

export function profileFor(user: User, displayName: string, phone?: string): Profile {
  return { userId: user.id, displayName: displayName.trim() || user.email, ...(phone ? { phone } : {}) };
}
