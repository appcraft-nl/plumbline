import { format } from '~/domain/cart.js';

export const send = (amount) => console.log(`sent ${format(amount)}`);
