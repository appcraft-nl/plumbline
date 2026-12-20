import type { User } from './account';

export interface Preferences {
  userId: string;
  language: 'en' | 'nl' | 'de';
  reminders: boolean;
}

export const defaultPreferences = (user: User): Preferences => ({ userId: user.id, language: 'en', reminders: true });

export function withLanguage(preferences: Preferences, language: string): Preferences {
  if (language !== 'en' && language !== 'nl' && language !== 'de') return preferences;
  return { ...preferences, language };
}
