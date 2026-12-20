import { page } from '../infra/pager';

const WARD_PAGERS: Record<string, string> = { A: '4101', B: '4102', C: '4103', ICU: '4900' };

export async function notifyWard(ward: string, message: string): Promise<boolean> {
  const pager = WARD_PAGERS[ward];
  if (!pager) return false;
  await page(pager, message);
  return true;
}
