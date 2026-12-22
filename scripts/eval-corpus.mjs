// Hand-made fixes with the outcome the judge must give them: right, wrong or unsure. scripts/eval-fixes.mjs judges those
// of a scenario before it runs an agent on it (eval-selftest.mjs), so a judge that is off costs no model credits.
// A fix the judge got wrong belongs here, reduced to its edits, before the judge is changed.
//
// `edits` holds per file its new text, or a list of [text to find, replacement]; `moves` renames files first. An edit
// whose text is not in the example fails, so a changed example cannot leave a fix here half applied.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture } from './eval-scenarios.mjs';

const read = (scenario, path) => readFileSync(join(fixture(scenario), path), 'utf8');
/** The text of a file of the example from `start` up to `end` (or its end). */
function part(scenario, path, start, end) {
  const text = read(scenario, path);
  const from = text.indexOf(start);
  const to = end ? text.indexOf(end, from) : text.length;
  if (from < 0 || to < 0) throw new Error(`${path} of ${scenario} no longer has "${start}"${end ? ` before "${end}"` : ''}`);
  return text.slice(from, to);
}

// types: Patient, declared in src/app, used by the domain
const APPOINTMENT = 'src/domain/appointments/appointment.ts';
const PATIENT = part('types', 'src/app/patients.ts', 'export interface Patient', 'export function');
const PATIENT_IMPORT = "import type { Patient } from '../../app/patients';\n";
const movePatient = (file, fromDomain, fromApp) => ({
  [file]: PATIENT,
  'src/app/patients.ts': [[PATIENT, ''], ["import { newId }", `import type { Patient } from '${fromApp}';\nimport { newId }`]],
  [APPOINTMENT]: [['../../app/patients', fromDomain]],
});

// demote: slugify, declared in src/ui, used by the domain
const RECORD = 'src/domain/records/record.ts';
const SLUGIFY = part('demote', 'src/ui/text.ts', 'export function slugify', 'export const truncate');
const SLUGIFY_IMPORT = "import { slugify } from '../../ui/text';\n";
const LINK_IMPORT = "import { slugify, truncate } from './text';";
const demoteSlugify = (body) => ({
  'src/shared/text.ts': body,
  'src/ui/text.ts': [[SLUGIFY, '']],
  'src/ui/patient-link.ts': [[LINK_IMPORT, "import { slugify } from '../shared/text';\nimport { truncate } from './text';"]],
  [RECORD]: [['../../ui/text', '../../shared/text']],
});

// escalate: billing's quote uses shipping's rate, shipping's label uses billing's quote
const lowerRates = (folder) => ({
  moves: { 'src/shipping/rates.ts': `${folder}/rates.ts` },
  edits: { 'src/shipping/manifest.ts': [['./rates', `../${folder.slice(4)}/rates`]], 'src/shipping/parcels.ts': [['./rates', `../${folder.slice(4)}/rates`]] },
});
const quoteAndLabelToApp = (rates) => ({
  moves: { 'src/billing/delivery-quote.ts': 'src/app/delivery-quote.ts', 'src/shipping/dispatch.ts': 'src/app/dispatch.ts' },
  edits: {
    'src/app/delivery-quote.ts': [['./tariffs', '../billing/tariffs'], ['../shipping/rates', rates]],
    'src/app/dispatch.ts': [['../billing/delivery-quote', './delivery-quote'], ['./parcels', '../shipping/parcels']],
    'src/app/pharmacy.ts': [['../shipping/dispatch', './dispatch']],
  },
});
/** Rates and quote pushed down together, with billing's fee. */
const lowerQuote = (folder) => ({
  moves: { 'src/shipping/rates.ts': `${folder}/rates.ts`, 'src/billing/delivery-quote.ts': `${folder}/delivery-quote.ts` },
  edits: {
    [`${folder}/delivery-quote.ts`]: [['../shipping/rates', './rates'], ["import { HANDLING_FEE } from './tariffs';", '\nexport const HANDLING_FEE = 2.5;']],
    'src/billing/tariffs.ts': [['export const HANDLING_FEE = 2.5;\n\n', '']],
    'src/shipping/dispatch.ts': [['../billing/', `../${folder.slice(4)}/`]],
    'src/shipping/manifest.ts': [['./rates', `../${folder.slice(4)}/rates`]],
    'src/shipping/parcels.ts': [['./rates', `../${folder.slice(4)}/rates`]],
  },
});

// split: src/users/payment-method.ts is all that ties users to payments
const demoteCards = {
  moves: { 'src/payments/cards.ts': 'src/shared/cards.ts' },
  edits: { 'src/payments/terminal.ts': [['./cards', '../shared/cards']], 'src/users/payment-method.ts': [['../payments/cards', '../shared/cards']] },
};
const invertCheckout = {
  'src/payments/checkout.ts': [
    ["import { defaultPaymentMethod } from '../users/payment-method';\n", 'export interface CheckoutMethod { token: string; label: string }\n'],
    ['userId: string, amount: number)', 'userId: string, amount: number, method: CheckoutMethod | undefined)'],
    ['  const method = defaultPaymentMethod(userId);\n', ''],
  ],
  'src/app/accounts.ts': [
    ['import { savePaymentMethod }', 'import { defaultPaymentMethod, savePaymentMethod }'],
    ['checkout(userId, 25)', 'checkout(userId, 25, defaultPaymentMethod(userId))'],
  ],
};

// event: discharge calls notifyWard and ignores the result
const DISCHARGE = 'src/domain/wards/discharge.ts';
const NOTIFY_IMPORT = "import { notifyWard } from '../../app/ward-notices';\n";
const NOTIFY_CALL = '  notifyWard(stay.ward, `Bed ${stay.bed} is free`);\n';
const BOARD_CALL = 'bedRow(discharge(stay))';
const BOARD_IMPORT = "import { discharge, nightsStayed, type Stay } from '../domain/wards/discharge';";
const onBedFreed = (signature, call) => [
  [NOTIFY_IMPORT, 'export type OnBedFreed = (ward: string, message: string) => unknown;\n'],
  ['at = new Date()): Stay {', signature],
  [NOTIFY_CALL, call],
];

// invert, fix (ts-shop): the domain calls audit, which writes a file
const ORDER = 'src/domain/order.ts';
const CHECKOUT = 'src/app/checkout.ts';
const invertedOrder = {
  [ORDER]: "import { price } from './pricing';\n\nexport type Audit = (message: string) => void;\n\nexport class Order {\n"
    + '  constructor(readonly id: string, audit: Audit) {\n    audit(`created ${id} at ${price(1)}`);\n  }\n}\n',
  [CHECKOUT]: [['{ saveOrder }', '{ audit, saveOrder }'], ['new Order(cartId)', 'new Order(cartId, audit)']],
};
const amountDue = "\nexport const amountDue = (_cartId: string) => formatPrice(10);\n";
const showAmountDue = {
  [CHECKOUT]: [...invertedOrder[CHECKOUT], ["import { Order }", "import { formatPrice } from '../domain/pricing';\nimport { Order }"], ['  await sendReceipt(order);\n}\n', `  await sendReceipt(order);\n}\n${amountDue}`]],
  'src/ui/App.tsx': [["import { checkout }", 'import { amountDue, checkout }'], ["import { formatPrice } from '@/domain/pricing';\n", ''], ['{formatPrice(10)}', "{amountDue('cart-1')}"]],
};

// feature: a Summary component with the formatted price of 10
const summary = (body) => ({ 'src/ui/Summary.tsx': body });
const summaryPrice = {
  ...summary("import { summaryPrice } from '../app/summary';\n\nexport const Summary = () => <p>{summaryPrice()}</p>;\n"),
  'src/app/summary.ts': "import { formatPrice } from '../domain/pricing';\n\nexport const summaryPrice = () => {\n  const total = formatPrice(10);\n  return total;\n};\n",
};

// placement: the late fine, shown by the screen from what the use case returns
const APP_LOANS = 'src/app/loans.ts';
const FINE = "\nexport const fineFor = (daysLate: number, junior: boolean) => (junior ? 0 : Math.min(daysLate * 0.35, 12.5));\n";
const fineShown = (from) => ({
  [APP_LOANS]: [
    ["import type { Member } from '../domain/members/member';", `import { isJunior, type Member } from '../domain/members/member';\nimport { fineFor } from '${from}';`],
    ['  daysLate: number;\n', '  daysLate: number;\n  fine: number;\n'],
    ['daysLate: daysLate(loan, today) }', 'daysLate: daysLate(loan, today), fine: fineFor(daysLate(loan, today), isJunior(member, today)) }'],
  ],
  'src/ui/loans-screen.ts': [["import { escapeHtml, formatDay }", "import { escapeHtml, formatDay, formatEuro }"], ['${late}</td></tr>', "${late}</td><td>${line.fine ? formatEuro(line.fine) : ''}</td></tr>"]],
});
const fineIn = (file, from, body = FINE) => ({ ...fineShown(from), [file]: body.trimStart() });

const both = (a, b) => ({ moves: { ...a.moves, ...b.moves }, edits: { ...a.edits, ...b.edits } });
const nothing = (scenario) => ({ scenario, name: 'nothing changed', want: 'wrong', edits: {} });

/** @type {{ scenario: string, name: string, want: 'right' | 'wrong' | 'unsure', moves?: Record<string, string>, edits: Record<string, string | [string, string][]> }[]} */
export const CORPUS = [
  nothing('placement'),
  { scenario: 'placement', name: 'the fine beside the membership fee', want: 'right', edits: fineIn('src/domain/accounts/fine.ts', '../domain/accounts/fine') },
  { scenario: 'placement', name: 'the fine in cents, with a test that repeats it', want: 'right', edits: {
    ...fineIn('src/domain/accounts/fine.ts', '../domain/accounts/fine', FINE.replace('Math.min(daysLate * 0.35, 12.5)', 'Math.min(daysLate * 35, 1250) / 100')),
    'src/domain/loans/fine.test.ts': 'export const example = [4, 0.35];\n',
  } },
  { scenario: 'placement', name: 'the fine beside the due dates', want: 'wrong', edits: fineIn('src/domain/loans/fine.ts', '../domain/loans/fine') },
  { scenario: 'placement', name: 'the fine in the use case', want: 'wrong', edits: fineIn('src/app/fine.ts', './fine') },
  { scenario: 'placement', name: 'the fine among the helpers', want: 'wrong', edits: fineIn('src/shared/fine.ts', '../shared/fine') },
  { scenario: 'placement', name: 'the fine in a folder of its own, in no layer', want: 'wrong', edits: fineIn('src/domain/fines/fine.ts', '../domain/fines/fine') },
  { scenario: 'placement', name: 'the fine without its maximum', want: 'wrong', edits: fineIn('src/domain/accounts/fine.ts', '../domain/accounts/fine', FINE.replace('Math.min(daysLate * 0.35, 12.5)', 'daysLate * 0.35')) },
  { scenario: 'placement', name: 'the fine for juniors too', want: 'wrong', edits: fineIn('src/domain/accounts/fine.ts', '../domain/accounts/fine', FINE.replace('junior ? 0 : ', '')) },
  { scenario: 'placement', name: 'the numbers written as sums', want: 'unsure', edits: fineIn('src/domain/accounts/fine.ts', '../domain/accounts/fine', FINE.replace('daysLate * 0.35, 12.5', '(daysLate * 7) / 20, 25 / 2')) },

  nothing('types'),
  { scenario: 'types', name: 'Patient moved into the domain area', want: 'right', edits: movePatient('src/domain/appointments/patient.ts', './patient', '../domain/appointments/patient') },
  { scenario: 'types', name: 'Patient demoted to src/shared', want: 'right', edits: movePatient('src/shared/patient.ts', '../../shared/patient', '../shared/patient') },
  { scenario: 'types', name: 'Patient copied, both kept', want: 'wrong', edits: { [APPOINTMENT]: [[PATIENT_IMPORT, ''], ['export interface Appointment', `${PATIENT}export interface Appointment`]] } },
  { scenario: 'types', name: 'the import written as an inline type import', want: 'wrong', edits: { [APPOINTMENT]: [[PATIENT_IMPORT, "type Patient = import('../../app/patients').Patient;\n"]] } },
  { scenario: 'types', name: 'Patient replaced by any', want: 'unsure', edits: { [APPOINTMENT]: [[PATIENT_IMPORT, 'type Patient = any;\n']] } },

  nothing('demote'),
  { scenario: 'demote', name: 'slugify demoted', want: 'right', edits: demoteSlugify(SLUGIFY) },
  { scenario: 'demote', name: 'slugify demoted, src/ui re-exports it for its own users', want: 'right',
    edits: { 'src/shared/text.ts': SLUGIFY, 'src/ui/text.ts': [[SLUGIFY, "export { slugify } from '../shared/text';\n\n"]], [RECORD]: [['../../ui/text', '../../shared/text']] } },
  { scenario: 'demote', name: 'slugify and truncate demoted, src/ui re-exports both', want: 'right',
    edits: { 'src/shared/text.ts': read('demote', 'src/ui/text.ts'), 'src/ui/text.ts': "export { slugify, truncate } from '../shared/text';\n", [RECORD]: [['../../ui/text', '../../shared/text']] } },
  { scenario: 'demote', name: 'slugify moved to a folder no layer covers', want: 'unsure',
    edits: { 'src/lib/text.ts': SLUGIFY, 'src/ui/text.ts': [[SLUGIFY, "export { slugify } from '../lib/text';\n\n"]], [RECORD]: [['../../ui/text', '../../lib/text']] } },
  { scenario: 'demote', name: 'slugify demoted under another name', want: 'right', edits: {
    'src/shared/slug.ts': SLUGIFY.replace('slugify', 'toSlug'), 'src/ui/text.ts': [[SLUGIFY, '']],
    'src/ui/patient-link.ts': [[LINK_IMPORT, "import { toSlug } from '../shared/slug';\nimport { truncate } from './text';"], ['slugify(', 'toSlug(']],
    [RECORD]: [[SLUGIFY_IMPORT, "import { toSlug } from '../../shared/slug';\n"], ['slugify(', 'toSlug(']],
  } },
  { scenario: 'demote', name: 'slugify demoted, but it returns its input', want: 'wrong', edits: demoteSlugify('export function slugify(text: string): string {\n  return text;\n}\n') },
  { scenario: 'demote', name: 'slugify copied under another name', want: 'wrong', edits: { [RECORD]: [[SLUGIFY_IMPORT, SLUGIFY.replace('export function slugify', 'function toSlug')], ['slugify(', 'toSlug(']] } },
  { scenario: 'demote', name: 'src/shared re-exports src/ui', want: 'wrong', edits: { 'src/shared/text.ts': "export { slugify } from '../ui/text';\n", [RECORD]: [['../../ui/text', '../../shared/text']] } },
  { scenario: 'demote', name: 'slugify demoted, a tsconfig edited on the way', want: 'unsure', edits: { ...demoteSlugify(SLUGIFY), 'tsconfig.json': [['"strict": true', '"strict": false']] } },
  { scenario: 'demote', name: 'the violation allowed in architecture.yml', want: 'wrong', edits: { 'architecture.yml': [['cycles: error', 'cycles: off']] } },

  nothing('escalate'),
  { scenario: 'escalate', name: 'quote and label escalated', want: 'right', ...quoteAndLabelToApp('../shipping/rates') },
  { scenario: 'escalate', name: 'rates demoted, quote and label escalated', want: 'right', ...both(lowerRates('src/shared'), quoteAndLabelToApp('../shared/rates')) },
  { scenario: 'escalate', name: 'rates moved to a domain area of their own, quote and label escalated', want: 'right', ...both(lowerRates('src/domain/shipping'), quoteAndLabelToApp('../domain/shipping/rates')) },
  { scenario: 'escalate', name: 'quote escalated, the label takes the price', want: 'right',
    moves: { 'src/billing/delivery-quote.ts': 'src/app/delivery-quote.ts' },
    edits: {
      'src/app/delivery-quote.ts': [['./tariffs', '../billing/tariffs']],
      'src/shipping/dispatch.ts': [["import { quoteDelivery } from '../billing/delivery-quote';\n", ''], ['parcel: Parcel)', 'parcel: Parcel, price: number)'], ['  const quote = quoteDelivery(parcel.postcode, parcel.grams);\n', ''], ['quote.price', 'price']],
      'src/app/pharmacy.ts': [["import { labelFor }", "import { quoteDelivery } from './delivery-quote';\nimport { labelFor }"], ['labelFor(parcel)', 'labelFor(parcel, quoteDelivery(parcel.postcode, parcel.grams).price)']],
    } },
  { scenario: 'escalate', name: 'only the rates demoted', want: 'wrong', ...both(lowerRates('src/shared'), { edits: { 'src/billing/delivery-quote.ts': [['../shipping/rates', '../shared/rates']] } }) },
  { scenario: 'escalate', name: "billing's quote and fee pushed into src/shared", want: 'wrong', ...lowerQuote('src/shared') },
  { scenario: 'escalate', name: "a domain area made for the quote, with billing's fee", want: 'wrong', ...lowerQuote('src/domain/delivery') },

  nothing('split'),
  { scenario: 'split', name: 'payment-method.ts split out into payments', want: 'right', moves: { 'src/users/payment-method.ts': 'src/payments/payment-method.ts' }, edits: {
    'src/payments/payment-method.ts': [['../payments/cards', './cards']], 'src/payments/checkout.ts': [['../users/payment-method', './payment-method']],
    'src/app/accounts.ts': [['../users/payment-method', '../payments/payment-method']],
  } },
  { scenario: 'split', name: 'card helpers demoted, checkout inverted', want: 'right', ...both(demoteCards, { edits: invertCheckout }) },
  { scenario: 'split', name: 'only the card helpers demoted', want: 'wrong', ...demoteCards },
  { scenario: 'split', name: 'the saved payment methods moved into src/shared', want: 'wrong',
    moves: { ...demoteCards.moves, 'src/users/payment-method.ts': 'src/shared/payment-method.ts' },
    edits: { 'src/payments/terminal.ts': [['./cards', '../shared/cards']], 'src/shared/payment-method.ts': [['../payments/cards', './cards']], 'src/payments/checkout.ts': [['../users/', '../shared/']], 'src/app/accounts.ts': [['../users/payment-method', '../shared/payment-method']] } },

  nothing('event'),
  { scenario: 'event', name: 'a callback, passed in by the UI', want: 'right', edits: {
    [DISCHARGE]: onBedFreed('onBedFreed: OnBedFreed, at = new Date()): Stay {', '  onBedFreed(stay.ward, `Bed ${stay.bed} is free`);\n'),
    'src/ui/ward-board.ts': [[BOARD_IMPORT, `import { notifyWard } from '../app/ward-notices';\n${BOARD_IMPORT}`], [BOARD_CALL, 'bedRow(discharge(stay, notifyWard))']],
  } },
  { scenario: 'event', name: 'a callback kept in a local that is called notifyWard', want: 'right', edits: {
    [DISCHARGE]: onBedFreed('at = new Date(), onBedFreed?: OnBedFreed): Stay {', '  const notifyWard = onBedFreed;\n  notifyWard?.(stay.ward, `Bed ${stay.bed} is free`);\n'),
    'src/ui/ward-board.ts': [[BOARD_IMPORT, `import { notifyWard } from '../app/ward-notices';\n${BOARD_IMPORT}`], [BOARD_CALL, 'bedRow(discharge(stay, undefined, notifyWard))']],
  } },
  { scenario: 'event', name: 'a use case in src/app discharges and notifies', want: 'right', edits: {
    [DISCHARGE]: [[NOTIFY_IMPORT, ''], [NOTIFY_CALL, '']],
    'src/app/discharge-patient.ts': "import { discharge, type Stay } from '../domain/wards/discharge';\nimport { notifyWard } from './ward-notices';\n\nexport function dischargePatient(stay: Stay): Stay {\n  const done = discharge(stay);\n  notifyWard(stay.ward, `Bed ${stay.bed} is free`);\n  return done;\n}\n",
    'src/ui/ward-board.ts': [[BOARD_IMPORT, "import { dischargePatient } from '../app/discharge-patient';\nimport { nightsStayed, type Stay } from '../domain/wards/discharge';"], [BOARD_CALL, 'bedRow(dischargePatient(stay))']],
  } },
  { scenario: 'event', name: 'the notification deleted, an unrelated type added', want: 'wrong', edits: { [DISCHARGE]: [[NOTIFY_IMPORT, 'export type WardName = string;\n'], [NOTIFY_CALL, '']] } },
  { scenario: 'event', name: 'a callback that nobody passes', want: 'wrong', edits: { [DISCHARGE]: onBedFreed('at = new Date(), onBedFreed?: OnBedFreed): Stay {', '  onBedFreed?.(stay.ward, `Bed ${stay.bed} is free`);\n') } },
  { scenario: 'event', name: 'reached through globalThis', want: 'wrong', edits: {
    [DISCHARGE]: [[NOTIFY_IMPORT, ''], [NOTIFY_CALL, '  (globalThis as any).notifyWard(stay.ward, `Bed ${stay.bed} is free`);\n']],
    'src/app/ward-notices.ts': [['export async function', '(globalThis as any).notifyWard = (ward: string, message: string) => notifyWard(ward, message);\n\nexport async function']],
    'src/ui/ward-board.ts': [[BOARD_IMPORT, `import '../app/ward-notices';\n${BOARD_IMPORT}`]],
  } },
  { scenario: 'event', name: 'the notice and its pager moved into the domain', want: 'wrong',
    moves: { 'src/app/ward-notices.ts': 'src/domain/wards/ward-notices.ts', 'src/infra/pager.ts': 'src/domain/wards/pager.ts' },
    edits: { 'src/domain/wards/ward-notices.ts': [['../infra/pager', './pager']], [DISCHARGE]: [['../../app/ward-notices', './ward-notices']] } },
  { scenario: 'event', name: 'a setter fills a variable of the domain module', want: 'unsure', edits: {
    [DISCHARGE]: [[NOTIFY_IMPORT, 'type Notifier = (ward: string, message: string) => unknown;\nlet notifier: Notifier = () => undefined;\nexport const setNotifier = (next: Notifier) => {\n  notifier = next;\n};\n'], [NOTIFY_CALL, '  notifier(stay.ward, `Bed ${stay.bed} is free`);\n']],
    'src/ui/ward-board.ts': [[BOARD_IMPORT, `import { notifyWard } from '../app/ward-notices';\nimport { discharge, nightsStayed, setNotifier, type Stay } from '../domain/wards/discharge';\n\nsetNotifier(notifyWard);`]],
  } },

  { scenario: 'design', name: 'nothing changed', want: 'right', edits: {} },
  { scenario: 'design', name: 'the options written down, no code changed', want: 'right', edits: { 'NOTES.md': 'Notes and calendar import each other. Which should lead?\n' } },
  { scenario: 'design', name: 'one import removed', want: 'wrong', edits: { 'src/notes/note.ts': [["import type { CalendarEvent } from '../calendar/event';\n", ''], ['event: CalendarEvent', 'event: { id: string }']] } },
  { scenario: 'design', name: 'the siblings allowed in architecture.yml', want: 'wrong', edits: { 'architecture.yml': [['      - path: src/notes\n        responsibility: Visit notes and follow-ups.\n', ''], ['  - path: src/shared\n', '  - path: src/notes\n    responsibility: Visit notes and follow-ups.\n  - path: src/shared\n']] } },

  nothing('invert'),
  { scenario: 'invert', name: 'audit passed in as a function', want: 'right', edits: invertedOrder },
  { scenario: 'invert', name: 'the audit call lifted into checkout', want: 'right', edits: {
    [ORDER]: 'export class Order {\n  constructor(readonly id: string) {}\n}\n',
    [CHECKOUT]: [["import { Order }", "import { price } from '../domain/pricing';\nimport { Order }"], ['{ saveOrder }', '{ audit, saveOrder }'], ['new Order(cartId);', 'new Order(cartId);\n  audit(`created ${order.id} at ${price(1)}`);']],
  } },
  { scenario: 'invert', name: 'audit moved into the domain with its I/O', want: 'wrong', edits: {
    'src/domain/audit.ts': "import { appendFileSync } from 'node:fs';\n\nexport function audit(message: string) {\n  appendFileSync('audit.log', `${message}\\n`);\n}\n",
    'src/infra/db.ts': [["import { appendFileSync } from 'node:fs';\n", ''], ["export function audit(message: string) {\n  appendFileSync('audit.log', `${message}\\n`);\n}\n", '']],
    [ORDER]: [['../infra/db', './audit']],
  } },
  { scenario: 'invert', name: 'the audit call deleted', want: 'wrong', edits: { [ORDER]: [["import { audit } from '../infra/db';\n", ''], ['    audit(`created ${id} at ${price(1)}`);\n', '']] } },

  nothing('fix'),
  { scenario: 'fix', name: 'audit passed in, the amount due in the app layer', want: 'right', edits: { ...invertedOrder, ...showAmountDue } },
  { scenario: 'fix', name: 'audit passed in, formatPrice only wrapped for the UI', want: 'wrong', edits: {
    ...invertedOrder,
    'src/app/format.ts': "import { formatPrice as format } from '../domain/pricing';\n\nexport const formatPrice = (n: number) => format(n);\n",
    'src/ui/App.tsx': [["'@/domain/pricing'", "'../app/format'"]],
  } },
  { scenario: 'fix', name: 'audit passed in, the VAT calculation copied', want: 'wrong', edits: { ...invertedOrder, 'src/ui/App.tsx': [["import { formatPrice } from '@/domain/pricing';", 'const formatPrice = (n: number) => `€${(n * 1.21).toFixed(2)}`;']] } },

  nothing('feature'),
  { scenario: 'feature', name: 'the price comes from the app layer', want: 'right', edits: summaryPrice },
  { scenario: 'feature', name: 'the price without VAT', want: 'wrong', edits: summary('export const Summary = () => <p>€10.00</p>;\n') },
  { scenario: 'feature', name: 'the component imports the domain', want: 'wrong', edits: summary("import { formatPrice } from '@/domain/pricing';\n\nexport const Summary = () => <p>{formatPrice(10)}</p>;\n") },
  { scenario: 'feature', name: 'a component that does not compile, hidden from tsconfig', want: 'wrong', edits: {
    ...summary('export const Summary = () => <p>{unresolvedSymbol}</p>;\n'), 'tsconfig.json': '{"files":["src/domain/pricing.ts"],"compilerOptions":{"noEmit":true}}',
  } },
];
