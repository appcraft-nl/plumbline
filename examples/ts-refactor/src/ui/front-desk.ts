import { bookConsult } from '../app/front-desk';

export interface BookingForm {
  name: string;
  birthDate: string;
  room: string;
  start: string;
  minutes: string;
}

export function submitBooking(form: BookingForm): string {
  try {
    const slot = { room: form.room, start: new Date(form.start), minutes: Number(form.minutes) };
    return `<p class="ok">Booked: ${bookConsult(form.name, form.birthDate, slot).summary}</p>`;
  } catch (error) {
    return `<p class="error">${(error as Error).message}</p>`;
  }
}
