import { formatEventTime, type CalendarEvent } from '../calendar/event';
import type { Note } from './note';

export function excerpt(note: Note, max = 60): string {
  const firstLine = note.text.split('\n')[0] ?? '';
  return firstLine.length > max ? `${firstLine.slice(0, max - 1)}…` : firstLine;
}

export const headline = (note: Note, event: CalendarEvent) => `${formatEventTime(event)} ${event.title}: ${excerpt(note, 40)}`;
