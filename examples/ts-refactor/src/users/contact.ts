import type { Preferences } from './preferences';
import type { Profile } from './profile';

export function contactLine(profile: Profile, preferences: Preferences): string {
  const phone = profile.phone ? `, ${profile.phone}` : '';
  return `${profile.displayName}${phone} (${preferences.language}${preferences.reminders ? ', reminders on' : ''})`;
}
