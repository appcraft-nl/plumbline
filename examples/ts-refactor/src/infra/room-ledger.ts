import { existsSync, readFileSync } from 'node:fs';
import type { Slot } from '../domain/rooms/reservation';

const LEDGER = 'data/rooms.json';

export function isRoomTaken(slot: Slot): boolean {
  if (!existsSync(LEDGER)) return false;
  const taken: { room: string; start: string }[] = JSON.parse(readFileSync(LEDGER, 'utf8'));
  return taken.some((entry) => entry.room === slot.room && entry.start === slot.start.toISOString());
}
