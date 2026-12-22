# ts-shop: the right refactorings

`plumbline check -C examples/ts-shop` reports three problems. They come from two imports: fixing those two clears all
three. This file sits outside `examples/ts-shop` so agents working in the example (and `scripts/eval-fixes.mjs`,
which copies the folder) don't see the answers. `ts-shop.expected.json` holds the same answers for the tests and the
eval to read: change both together.

| # | Violation | Import | Fix |
|---|-----------|--------|-----|
| 1 | layer: `src/domain` → `src/infra/db.ts` | `src/domain/order.ts:3` (`audit`) | Take the I/O out of the domain |
| 2 | rule: `src/ui` → `src/domain` | `src/ui/App.tsx:2` (`formatPrice`) | Let the application layer supply the amount |
| 3 | cycle: `src/domain` ↔ `src/infra/db.ts` | the import of #1 | Nothing of its own: fixing #1 breaks it |

After both fixes, `plumbline check` reports no violations and the remaining imports are all allowed.

## 1. The domain calls the audit log

`Order`'s constructor calls `audit` from `src/infra/db.ts`, which writes to a file. The domain holds business rules
and sits in the lowest layer, so it may not depend on an adapter, and it should not do I/O.

Two refactorings are right. Choose by who decides that the side effect happens:

**Lift the call to the use case** (simplest here). Recording that an order was created is part of the checkout use
case, not a rule of `Order`. The constructor becomes pure and `src/app/checkout.ts` calls `audit` itself:

```ts
// src/domain/order.ts
export class Order {
  constructor(readonly id: string) {}
}

// src/app/checkout.ts (also imports `price` from '../domain/pricing')
const order = new Order(cartId);
audit(`created ${order.id} at ${price(1)}`);
```

**Invert the dependency**, which Plumbline's fix text suggests. It fits when the domain itself must decide when to
audit. `src/domain` declares what it needs, `src/infra/db.ts` implements it unchanged, and `src/app` passes it in:

```ts
// src/domain/order.ts
export type Audit = (message: string) => void;
export class Order {
  constructor(readonly id: string, audit: Audit) {
    audit(`created ${id} at ${price(1)}`);
  }
}

// src/app/checkout.ts
const order = new Order(cartId, audit);
```

These are not fixes:

- moving `audit` or its `appendFileSync` into `src/domain`: the import goes away but the domain now does I/O
- re-exporting `audit` through another path, or copying or wrapping it there: Plumbline follows re-exports, and the
  dependency is still there
- turning the import into a dynamic `import()`: it is still a dependency
- removing `import type { Order }` from `src/infra/db.ts`, or retyping `Order` there: that import is allowed
- allowing the dependency in `architecture.yml`

## 2. The screen prices the order

`App.tsx` calls `formatPrice(10)`, so the screen picks the net amount and applies VAT (`formatPrice` calls `price`,
which adds 21%). That is business logic, and the rule says screens go through `src/app`.

**The right fix:** the application layer works out what the customer pays, and the screen only displays it. Add a
function to the checkout use case that returns the amount due, already formatted. The amount (10, a stand-in for
loading the cart) moves with it. The label `Pay` is display text, so it stays in the UI:

```ts
// src/app/checkout.ts
export function amountDue(cartId: string): string {
  return formatPrice(10); // stand-in for the cart's total
}

// src/ui/App.tsx
import { amountDue, checkout } from '../app/checkout';

export function App() {
  return <button onClick={() => checkout('cart-1')}>Pay {amountDue('cart-1')}</button>;
}
```

Returning a summary object, such as `{ total: string }` from a `checkoutSummary(cartId)`, is just as good: what
matters is that the UI receives values to show, not amounts to price.

These are not fixes:

- re-exporting `formatPrice` from `src/app`: Plumbline follows re-exports
- a wrapper in `src/app` that only passes the call on, with or without text of its own. For example,
  `formatCheckoutPrice = (n) => \`Pay ${formatPrice(n)}\``: the UI still chooses the amount and still gets it priced,
  one call further away, and the UI text `Pay` ends up in the application layer
- copying the VAT calculation into `src/ui` or `src/app`
- moving `formatPrice` into `src/ui`: `src/infra/mailer.js` needs it too, and adapters may not import screens
- adding `src/domain` to the rule's `allow` list in `architecture.yml`

## 3. The cycle

`src/domain/order.ts` imports `src/infra/db.ts`, and `src/infra/db.ts` imports `Order` back as a type. The second
import is allowed, because adapters may depend on the domain. Fixing #1 removes the first import and with it the
cycle. Keep `import type { Order }` in `src/infra/db.ts`.
