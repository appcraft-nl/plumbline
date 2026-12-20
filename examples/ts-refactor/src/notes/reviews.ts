import { durationOf, type CalendarEvent } from '../calendar/event';
import type { Note } from './note';

export function unreviewed(events: CalendarEvent[], notes: Note[]): CalendarEvent[] {
  const noted = new Set(notes.map((note) => note.eventId));
  return events.filter((event) => durationOf(event) >= 30 && !noted.has(event.id));
}
