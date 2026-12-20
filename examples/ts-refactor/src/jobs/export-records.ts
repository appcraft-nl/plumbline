import { archiveName, type MedicalRecord } from '../domain/records/record';

export function exportPlan(records: MedicalRecord[]): { file: string; body: string }[] {
  return records.map((record) => ({ file: archiveName(record), body: JSON.stringify(record, null, 2) }));
}
