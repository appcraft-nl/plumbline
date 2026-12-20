import { templateFor } from '../notes/templates';
import type { CalendarEvent } from './event';

export const isRecurring = (event: CalendarEvent) => event.repeatsWeekly === true;

export function nextOccurrence(event: CalendarEvent): CalendarEvent & { template: string } {
  const week = 7 * 86_400_000;
  const start = new Date(event.start.getTime() + week);
  const end = new Date(event.end.getTime() + week);
  return { ...event, id: `${event.id}+1`, start, end, notes: [], template: templateFor(event) };
}
