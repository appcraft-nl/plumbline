import { total } from './cart.js';

if (total([1, 2]) !== 3) throw new Error('total');
