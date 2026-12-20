import { newId } from '../shared/ids';

export interface Patient {
  id: string;
  name: string;
  birthDate: string;
  insurer?: string;
}

export function registerPatient(name: string, birthDate: string, insurer?: string): Patient {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) throw new Error(`Not a date: ${birthDate}`);
  return { id: newId('pat'), name: name.trim(), birthDate, ...(insurer ? { insurer } : {}) };
}
