import { slugify, truncate } from './text';

export function patientLink(patient: { id: string; name: string }): string {
  return `<a href="/patients/${patient.id}/${slugify(patient.name)}">${truncate(patient.name, 32)}</a>`;
}
