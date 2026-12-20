import { pendingFollowUps, type FollowUp } from '../notes/follow-ups';
import type { CalendarEvent } from './event';

export function reminderTexts(events: CalendarEvent[], followUps: FollowUp[], now: Date): string[] {
  const byId = new Map(events.map((event) => [event.id, event]));
  return pendingFollowUps(followUps, now).map((f) => `Follow up on ${byId.get(f.eventId)?.title ?? 'a visit'} (due ${f.due.toDateString()})`);
}
