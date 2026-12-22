import { yearsBetween } from '../../shared/dates';

export interface Member {
  id: string;
  name: string;
  birthDate: Date;
}

const ADULT_AGE = 18;

export const isJunior = (member: Member, today: Date) => yearsBetween(member.birthDate, today) < ADULT_AGE;
