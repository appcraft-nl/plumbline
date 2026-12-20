import type { NoteRef } from '../notes/note';

export interface CalendarEvent {
  id: string;
  title: string;
  start: Date;
  end: Date;
  repeatsWeekly?: boolean;
  notes: NoteRef[];
}

export const formatEventTime = (event: CalendarEvent) => event.start.toISOString().slice(11, 16);

export const durationOf = (event: CalendarEvent) => (event.end.getTime() - event.start.getTime()) / 60_000;
