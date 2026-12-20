import type { CalendarEvent } from '../calendar/event';
import { nextFreeSlot } from '../calendar/slots';
import type { Note } from './note';

export interface FollowUp {
  noteId: string;
  eventId: string;
  due: Date;
  done: boolean;
}

export function planFollowUp(note: Note, events: CalendarEvent[], after: Date): FollowUp {
  const slot = nextFreeSlot(events, after, 15);
  return { noteId: note.id, eventId: note.eventId ?? '', due: slot, done: false };
}

export const hasOpenFollowUp = (eventId: string, followUps: FollowUp[]) => followUps.some((f) => f.eventId === eventId && !f.done);

export const pendingFollowUps = (followUps: FollowUp[], before: Date) => followUps.filter((f) => !f.done && f.due < before);
