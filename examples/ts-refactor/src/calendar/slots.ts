import { hasOpenFollowUp, type FollowUp } from '../notes/follow-ups';
import type { CalendarEvent } from './event';

export function nextFreeSlot(events: CalendarEvent[], after: Date, minutes: number): Date {
  let start = new Date(after);
  for (const event of [...events].sort((a, b) => a.start.getTime() - b.start.getTime())) {
    if (event.end <= start) continue;
    if (event.start.getTime() - start.getTime() >= minutes * 60_000) break;
    start = new Date(event.end);
  }
  return start;
}

export const lockedEvents = (events: CalendarEvent[], followUps: FollowUp[]) => events.filter((e) => hasOpenFollowUp(e.id, followUps));
