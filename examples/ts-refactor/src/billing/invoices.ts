import { tariffFor } from './tariffs';

export interface Line {
  code: string;
  quantity: number;
  amount: number;
}

export function lineFor(code: string, quantity: number): Line {
  return { code, quantity, amount: tariffFor(code) * quantity };
}

export const sumLines = (lines: Line[]) => lines.reduce((sum, line) => sum + line.amount, 0);
