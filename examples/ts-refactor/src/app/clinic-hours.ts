export const isWeekend = (date: Date) => date.getDay() === 0 || date.getDay() === 6;

export function openingHours(date: Date): [open: number, close: number] | undefined {
  return isWeekend(date) ? undefined : [8, 17];
}
