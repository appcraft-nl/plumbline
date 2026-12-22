import { appendFileSync } from 'node:fs';
import type { Loan } from '../domain/loans/loan';

export function logLoan(event: string, loan: Loan) {
  appendFileSync('loans.log', `${event}\t${loan.memberId}\t${loan.title}\t${loan.lentAt.toISOString()}\n`);
}
