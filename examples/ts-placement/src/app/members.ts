import { yearlyFee } from '../domain/accounts/membership';
import { isJunior, type Member } from '../domain/members/member';

export function membership(member: Member, today: Date) {
  const junior = isJunior(member, today);
  return { name: member.name, group: junior ? 'junior' : 'adult', fee: yearlyFee(junior) };
}
