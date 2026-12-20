import { shiftPay, weekendShifts, type Shift } from '../domain/rota/on-call';

export function payroll(shifts: Shift[], rates: Record<string, number>): Record<string, number> {
  const pay: Record<string, number> = {};
  for (const shift of shifts) pay[shift.doctor] = (pay[shift.doctor] ?? 0) + shiftPay(shift, rates[shift.doctor] ?? 0);
  return pay;
}

export const weekendCount = (shifts: Shift[], doctor: string) => weekendShifts(shifts, doctor).length;
