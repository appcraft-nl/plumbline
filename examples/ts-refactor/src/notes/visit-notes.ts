import { eventsOn } from '../calendar/agenda-items';
import type { CalendarEvent } from '../calendar/event';
import type { Note } from './note';

export function notesForDay(day: Date, events: CalendarEvent[], notes: Note[]): Note[] {
  const ids = new Set(eventsOn(day, events).map((event) => event.id));
  return notes.filter((note) => note.eventId !== undefined && ids.has(note.eventId));
}
