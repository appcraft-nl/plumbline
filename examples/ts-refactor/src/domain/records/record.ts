import { slugify } from '../../ui/text';

export interface RecordEntry {
  date: string;
  author: string;
  text: string;
}

export interface MedicalRecord {
  patientId: string;
  patientName: string;
  entries: RecordEntry[];
}

export function addEntry(record: MedicalRecord, entry: RecordEntry): MedicalRecord {
  if (!entry.text.trim()) throw new Error('An entry needs text');
  return { ...record, entries: [...record.entries, entry] };
}

export function archiveName(record: MedicalRecord): string {
  return `${slugify(record.patientName)}-${record.patientId}.json`;
}
