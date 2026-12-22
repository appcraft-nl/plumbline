import { loansOf, type LoanLine } from '../app/loans';
import type { Loan } from '../domain/loans/loan';
import type { Member } from '../domain/members/member';
import { escapeHtml, formatDay } from '../shared/text';

function row(line: LoanLine) {
  const late = line.daysLate > 0 ? `${line.daysLate} days late` : '';
  return `<tr><td>${escapeHtml(line.title)}</td><td>${formatDay(line.due)}</td><td>${late}</td></tr>`;
}

export function loansScreen(member: Member, loans: Loan[], today: Date) {
  const rows = loansOf(member, loans, today).map(row);
  return `<h1>Loans of ${escapeHtml(member.name)}</h1><table>${rows.join('')}</table>`;
}
