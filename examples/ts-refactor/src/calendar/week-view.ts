import type { Note } from '../notes/note';
import { durationOf, type CalendarEvent } from './event';

export function weekLoad(events: CalendarEvent[], notes: Note[]): { minutes: number; withNotes: number } {
  const noted = new Set(notes.map((note) => note.eventId));
  return {
    minutes: events.reduce((sum, event) => sum + durationOf(event), 0),
    withNotes: events.filter((event) => noted.has(event.id)).length,
  };
}
