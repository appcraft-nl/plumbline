import type { User } from './account';

export type Role = 'patient' | 'nurse' | 'doctor' | 'admin';

const roles = new Map<string, Role>();

export function assignRole(user: User, role: Role): void {
  roles.set(user.id, role);
}

export const roleOf = (user: User): Role => roles.get(user.id) ?? 'patient';

export const canReadRecords = (user: User) => roleOf(user) === 'doctor' || roleOf(user) === 'nurse';
