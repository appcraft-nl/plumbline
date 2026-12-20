import { excerpt } from '../notes/excerpts';
import type { Note } from '../notes/note';
import { formatEventTime, type CalendarEvent } from './event';

export function eventsOn(day: Date, events: CalendarEvent[]): CalendarEvent[] {
  const date = day.toISOString().slice(0, 10);
  return events.filter((event) => event.start.toISOString().slice(0, 10) === date);
}

export function agendaLine(event: CalendarEvent, notes: Note[]): string {
  const first = notes.find((note) => note.eventId === event.id);
  return `${formatEventTime(event)} ${event.title}${first ? ` (${excerpt(first, 30)})` : ''}`;
}
