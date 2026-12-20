import { discharge, nightsStayed, type Stay } from '../domain/wards/discharge';

export function bedRow(stay: Stay): string {
  return `<tr><td>${stay.bed}</td><td>${stay.patientId}</td><td>${nightsStayed(stay)} nights</td></tr>`;
}

export function onDischarge(stay: Stay): string {
  return bedRow(discharge(stay));
}
