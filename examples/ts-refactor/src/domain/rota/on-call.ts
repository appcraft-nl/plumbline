import { isWeekend } from '../../app/clinic-hours';

export interface Shift {
  doctor: string;
  date: Date;
  hours: number;
}

export function shiftPay(shift: Shift, hourlyRate: number): number {
  return shift.hours * hourlyRate * (isWeekend(shift.date) ? 1.5 : 1);
}

export function weekendShifts(shifts: Shift[], doctor: string): Shift[] {
  return shifts.filter((shift) => shift.doctor === doctor && isWeekend(shift.date));
}
