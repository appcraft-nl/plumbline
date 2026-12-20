import { agendaLine } from '../calendar/agenda-items';
import type { CalendarEvent } from '../calendar/event';
import type { Note } from '../notes/note';
import { notesForDay } from '../notes/visit-notes';

export function dayOverview(day: Date, events: CalendarEvent[], notes: Note[]): string[] {
  const lines = events.map((event) => agendaLine(event, notes));
  return [...lines, ...notesForDay(day, events, notes).map((note) => `- ${note.text}`)];
}
