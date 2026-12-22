import { addDays, daysBetween } from '../../shared/dates';

export interface Loan {
  memberId: string;
  title: string;
  lentAt: Date;
  renewals: number;
}

const LOAN_DAYS = 21;
const MAX_RENEWALS = 2;

export const lend = (memberId: string, title: string, lentAt: Date): Loan => ({ memberId, title, lentAt, renewals: 0 });

export const dueDate = (loan: Loan) => addDays(loan.lentAt, LOAN_DAYS * (1 + loan.renewals));

export const daysLate = (loan: Loan, today: Date) => Math.max(0, daysBetween(dueDate(loan), today));

export function renew(loan: Loan, today: Date): Loan {
  if (loan.renewals >= MAX_RENEWALS) throw new Error(`${loan.title} cannot be renewed again`);
  if (daysLate(loan, today) > 0) throw new Error(`${loan.title} is late and has to come back first`);
  return { ...loan, renewals: loan.renewals + 1 };
}
