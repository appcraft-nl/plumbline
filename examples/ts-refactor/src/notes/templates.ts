import { isRecurring } from '../calendar/recurrence';
import type { CalendarEvent } from '../calendar/event';

const TEMPLATES: Record<string, string> = {
  intake: 'Complaint:\nHistory:\nPlan:',
  checkup: 'Since last visit:\nMeasurements:\nPlan:',
  series: 'Session:\nProgress:\nNext session:',
};

export function templateFor(event: CalendarEvent): string {
  if (isRecurring(event)) return TEMPLATES.series!;
  return event.title.toLowerCase().includes('intake') ? TEMPLATES.intake! : TEMPLATES.checkup!;
}
