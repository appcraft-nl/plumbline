import { membership } from '../app/members';
import type { Member } from '../domain/members/member';
import { escapeHtml, formatEuro } from '../shared/text';

export function memberCard(member: Member, today: Date) {
  const { name, group, fee } = membership(member, today);
  return `<section><h2>${escapeHtml(name)}</h2><p>${group}, ${formatEuro(fee)} a year</p></section>`;
}
