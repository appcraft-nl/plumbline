import { isRoomTaken } from '../../infra/room-ledger';
import { newId } from '../../shared/ids';

export interface Slot {
  room: string;
  start: Date;
  minutes: number;
}

export interface Reservation {
  id: string;
  slot: Slot;
  purpose: string;
}

export function reserveRoom(slot: Slot, purpose: string): Reservation {
  if (slot.minutes <= 0) throw new Error('A reservation needs a duration');
  if (isRoomTaken(slot)) throw new Error(`Room ${slot.room} is taken at ${slot.start.toISOString()}`);
  return { id: newId('res'), slot, purpose };
}
