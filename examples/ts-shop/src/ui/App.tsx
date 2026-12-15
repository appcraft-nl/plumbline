import { checkout } from '../app/checkout';
import { formatPrice } from '@/domain/pricing';

export function App() {
  return <button onClick={() => checkout('cart-1')}>Pay {formatPrice(10)}</button>;
}
