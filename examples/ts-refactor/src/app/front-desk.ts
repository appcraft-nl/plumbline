import { reserveRoom, type Slot } from '../domain/rooms/reservation';
import { openingHours } from './clinic-hours';
import { formatMinutes } from './format';
import { registerPatient } from './patients';

export function bookConsult(name: string, birthDate: string, slot: Slot) {
  const hours = openingHours(slot.start);
  if (!hours) throw new Error('The clinic is closed that day');
  const hour = slot.start.getHours();
  if (hour < hours[0] || hour >= hours[1]) throw new Error(`The clinic is open from ${hours[0]}:00 to ${hours[1]}:00`);
  const patient = registerPatient(name, birthDate);
  const reservation = reserveRoom(slot, `consult with ${patient.name}`);
  return { patient, reservation, summary: `${patient.name}, room ${slot.room}, ${formatMinutes(slot.minutes)}` };
}
