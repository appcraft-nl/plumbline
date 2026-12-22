import { daysLate, dueDate, lend, renew, type Loan } from '../domain/loans/loan';
import type { Member } from '../domain/members/member';
import { logLoan } from '../infra/loan-log';

export interface LoanLine {
  title: string;
  due: Date;
  daysLate: number;
}

export function lendBook(member: Member, title: string, today: Date) {
  const loan = lend(member.id, title, today);
  logLoan('lent', loan);
  return loan;
}

export function renewLoan(loan: Loan, today: Date) {
  const renewed = renew(loan, today);
  logLoan('renewed', renewed);
  return renewed;
}

/** A member's loans, the first one due on top. */
export function loansOf(member: Member, loans: Loan[], today: Date): LoanLine[] {
  return loans
    .filter((loan) => loan.memberId === member.id)
    .map((loan) => ({ title: loan.title, due: dueDate(loan), daysLate: daysLate(loan, today) }))
    .sort((a, b) => a.due.getTime() - b.due.getTime());
}
