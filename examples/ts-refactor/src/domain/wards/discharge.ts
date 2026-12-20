import { notifyWard } from '../../app/ward-notices';

export interface Stay {
  patientId: string;
  ward: string;
  bed: string;
  admittedAt: Date;
  dischargedAt?: Date;
}

export function discharge(stay: Stay, at = new Date()): Stay {
  if (stay.dischargedAt) throw new Error(`Patient ${stay.patientId} was already discharged`);
  if (at < stay.admittedAt) throw new Error('A discharge cannot come before the admission');
  notifyWard(stay.ward, `Bed ${stay.bed} is free`);
  return { ...stay, dischargedAt: at };
}

export const nightsStayed = (stay: Stay) =>
  Math.max(0, Math.floor(((stay.dischargedAt ?? new Date()).getTime() - stay.admittedAt.getTime()) / 86_400_000));
