const TARIFFS: Record<string, number> = { consult: 45, 'follow-up': 30, vaccination: 22.5, 'home-visit': 80, prescription: 12 };

export const HANDLING_FEE = 2.5;

export function tariffFor(code: string): number {
  const tariff = TARIFFS[code];
  if (tariff === undefined) throw new Error(`Unknown tariff: ${code}`);
  return tariff;
}
