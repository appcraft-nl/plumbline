import { endOf, type Appointment } from '../domain/appointments/appointment';
import { patientLink } from './patient-link';

const time = (date: Date) => date.toISOString().slice(11, 16);

export function agendaRow(appointment: Appointment): string {
  return `<tr><td>${time(appointment.start)}–${time(endOf(appointment))}</td><td>${patientLink(appointment.patient)}</td></tr>`;
}

export const agendaTable = (appointments: Appointment[]) => `<table>${appointments.map(agendaRow).join('')}</table>`;
