import type { Patient } from '../../app/patients';
import { newId } from '../../shared/ids';

export interface Appointment {
  id: string;
  patient: Patient;
  start: Date;
  minutes: number;
}

export function schedule(patient: Patient, start: Date, minutes = 15): Appointment {
  if (minutes <= 0) throw new Error('An appointment needs a duration');
  return { id: newId('apt'), patient, start, minutes };
}

export const endOf = (appointment: Appointment) => new Date(appointment.start.getTime() + appointment.minutes * 60_000);

export function overlaps(a: Appointment, b: Appointment): boolean {
  return a.start < endOf(b) && b.start < endOf(a);
}
