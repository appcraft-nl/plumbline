import { checkout } from '~/app/checkout.js';

export const App = () => <button onClick={() => checkout([1, 2])}>Pay</button>;
