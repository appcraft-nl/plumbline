// Wrong way: the domain reaches into infrastructure.
import { audit } from '../infra/audit.cjs';

export const total = (items) => items.reduce((sum, n) => sum + n, 0);
export const format = (amount) => (audit(String(amount)), amount.toFixed(2));
