import type { CalendarEvent } from '../calendar/event';
import { newId } from '../shared/ids';

export interface Note {
  id: string;
  author: string;
  text: string;
  eventId?: string;
  createdAt: Date;
}

export type NoteRef = Pick<Note, 'id' | 'author'>;

export function noteFor(event: CalendarEvent, author: string, text: string): Note {
  return { id: newId('note'), author, text: text.trim(), eventId: event.id, createdAt: new Date() };
}
