import { price } from './pricing';
// Deliberate violation: the domain reaches into infrastructure.
import { audit } from '../infra/db';

export class Order {
  constructor(readonly id: string) {
    audit(`created ${id} at ${price(1)}`);
  }
}
