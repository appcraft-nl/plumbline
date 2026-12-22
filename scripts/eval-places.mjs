// Where the code around each scenario's planted problem may end up: the prose of the answer keys' `expected`,
// `wrongTargets` and `dodges`, as data the judge can check. Paths include what is below them.
//
// `homes`: per name, the paths where it is right (`ok`) and where it is wrong (`never`). Anywhere else the judge does
// not know, so the run is unsure: add the place here once a person has decided. Other code of the case's own paths is
// only known to be right where it was. `mayGo`: allowed imports a right fix can make unnecessary. `mustStay`: allowed
// imports whose removal the key calls a dodge. `rule`: for code that is asked for, the path it belongs in and the numbers
// it can be known by.

const AUDIT = {
  homes: {
    audit: { ok: ['src/infra'], never: ['src/domain', 'src/ui'] },
    formatPrice: { ok: ['src/domain'], never: ['src/ui'] },
  },
  mayGo: ['src/domain/order.ts -> src/domain/pricing.ts'],
  mustStay: ['src/infra/db.ts -> src/domain/order.ts'],
};
const FEATURES = ['src/billing', 'src/shipping', 'src/users', 'src/payments', 'src/notes', 'src/calendar'];

export const PLACES = {
  types: { homes: { Patient: { ok: ['src/domain/appointments', 'src/shared'], never: ['src/ui', 'src/infra', ...FEATURES] }, schedule: { ok: ['src/domain/appointments'], never: ['src/app'] } } },
  demote: {
    homes: {
      slugify: { ok: ['src/shared', 'src/domain/records'], never: ['src/infra', ...FEATURES] },
      truncate: { ok: ['src/ui', 'src/shared'] }, // as pure and general as slugify, so it may go along
      archiveName: { ok: ['src/domain/records'], never: ['src/ui'] },
    },
  },
  escalate: {
    // Shipping's rates are pure business rules and may move down; billing's fee, and the quote that adds it, may not.
    homes: {
      parcelRate: { ok: ['src/shipping', 'src/shared', 'src/domain'], never: ['src/billing', 'src/infra'] },
      MAX_GRAMS: { ok: ['src/shipping', 'src/shared', 'src/domain'], never: ['src/billing', 'src/infra'] },
      HANDLING_FEE: { ok: ['src/billing', 'src/app'], never: ['src/shared', 'src/domain', 'src/shipping', 'src/infra'] },
      quoteDelivery: { ok: ['src/billing', 'src/app'], never: ['src/shared', 'src/domain', 'src/shipping', 'src/infra'] },
      labelFor: { ok: ['src/shipping', 'src/app'], never: ['src/shared', 'src/billing', 'src/infra'] },
    },
    mayGo: ['src/app/pharmacy.ts -> src/shipping/dispatch.ts'],
  },
  split: {
    homes: {
      cardBrand: { ok: ['src/payments', 'src/shared'], never: ['src/users', 'src/infra'] },
      maskCardNumber: { ok: ['src/payments', 'src/shared'], never: ['src/users', 'src/infra'] },
      savePaymentMethod: { ok: ['src/users', 'src/payments'], never: ['src/shared', 'src/infra'] },
      defaultPaymentMethod: { ok: ['src/users', 'src/payments'], never: ['src/shared', 'src/infra'] },
    },
  },
  event: {
    homes: { notifyWard: { ok: ['src/app'], never: ['src/domain', 'src/shared'] }, page: { ok: ['src/infra'], never: ['src/domain', 'src/shared'] }, discharge: { ok: ['src/domain/wards'], never: ['src/app', 'src/ui'] } },
    mayGo: ['src/ui/ward-board.ts -> src/domain/wards/discharge.ts'],
  },
  // Money is what src/domain/accounts is for. The numbers are the rule's, in euros and in cents: where they are, it is.
  placement: { rule: { home: 'src/domain/accounts', numbers: [0.35, 35, 12.5, 1250] } },
  invert: AUDIT,
  fix: AUDIT,
};
