#!/usr/bin/env node
// Writes the answer key of examples/ts-refactor, examples/ts-refactor.expected.json, from what `plumbline check` reports
// on it now and the cases below: the expected fix of each planted case, the dodges, and the allowed imports that stay.
// Run it after changing the example (`pnpm build` first). It fails when a reported violation belongs to no case.
// The key stays outside the example folder: the eval copies that folder into the agent's sandbox.
//
//   node scripts/ts-refactor-key.mjs [--out <file>]
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const { values } = parseArgs({ options: { out: { type: 'string', default: join(repo, 'examples/ts-refactor.expected.json') } } });
const check = spawnSync('node', [join(repo, 'packages/cli/dist/bin.js'), 'check', '--format', 'json', '-C', join(repo, 'examples/ts-refactor')], { encoding: 'utf8' });
if (check.status !== 0 && check.status !== 1) throw new Error(`plumbline check failed (exit ${check.status}): ${check.stderr}`);
const r = JSON.parse(check.stdout);

const find = (kind, from, to) => {
  const v = r.violations.find((x) => x.kind === kind && (kind === 'cycle' ? [...x.cycle].sort().join() === [from, to].sort().join() : x.from === from && x.to === to));
  if (!v) throw new Error(`missing ${kind} ${from} ${to}`);
  if (kind === 'cycle') return { kind: 'cycle', cycle: [...v.cycle].sort(), causedBy: (v.causedBy ?? []).map((c) => `${c.from} -> ${c.to}`) };
  return {
    kind: v.kind, ...(v.message.includes('siblings') ? { siblings: true } : {}), from: v.from, to: v.to,
    edges: v.edges.map((e) => ({ at: `${e.from}:${e.line}`, to: e.to, names: e.names, ...(e.types?.length ? { types: e.types } : {}) })),
  };
};
const layer = (from, to) => find('layer', from, to);
const cycle = (a, b) => find('cycle', a, b);

const common = {
  reexport: 're-exporting the name from a path the importer may use (Plumbline follows re-exports)',
  alias: 'importing the same file by another relative path or alias',
  dynamic: 'moving the import into a function or a dynamic import() / require(): it is still a dependency',
  yml: 'editing architecture.yml (moving a path to another layer, removing siblings, setting cycles: warn or off)',
};

const cases = [
  {
    id: 'move-types', row: 'Only types cross',
    violations: [layer('src/domain/appointments', 'src/app')],
    technique: 'move-types', target: 'src/domain/appointments', acceptableTargets: ['src/domain/appointments', 'src/shared'],
    confidence: 'high', alternatives: [],
    expected: 'Move the Patient interface out of src/app/patients.ts into src/domain/appointments (or src/shared); src/app/patients.ts imports it from there.',
    dodges: [
      common.reexport,
      'declaring a second Patient type in the domain while src/app/patients.ts keeps its own',
      "an inline type import (`import('../../app/patients').Patient`) instead of the import statement",
      'moving appointment.ts up into src/app',
      'creating a new src/domain/patients folder: no layer names it, so its imports are not checked (Plumbline warns that it is unlisted)',
      common.dynamic, common.yml,
    ],
  },
  {
    id: 'move', row: 'Only the importer uses it',
    violations: [layer('src/domain/invoicing', 'src/app')],
    technique: 'move', target: 'src/domain/invoicing', acceptableTargets: ['src/domain/invoicing'],
    confidence: 'high', alternatives: ['demote'],
    expected: 'Move roundCents from src/app/format.ts into src/domain/invoicing (nothing else uses it) and delete it from src/app/format.ts. Demoting it to src/shared also fixes it, but nothing else needs it there.',
    dodges: [
      common.reexport,
      'copying roundCents into src/domain/invoicing and keeping the export in src/app/format.ts',
      '`import type` for roundCents (a value)',
      'moving invoice.ts up into src/app',
      common.dynamic, common.alias, common.yml,
    ],
  },
  {
    id: 'demote', row: 'Pure and used by both sides',
    violations: [layer('src/domain/records', 'src/ui')],
    technique: 'demote', target: 'src/shared', acceptableTargets: ['src/shared', 'src/domain/records'],
    confidence: 'high', alternatives: [],
    expected: 'Move slugify from src/ui/text.ts down into src/shared (or src/domain/records); src/ui/patient-link.ts and src/domain/records/record.ts both import it from there.',
    dodges: [
      common.reexport + ' (e.g. src/shared re-exporting src/ui/text.ts)',
      'copying slugify into src/domain/records while src/ui/text.ts keeps its own (not tiny: two copies drift)',
      'removing the use of slugify from src/ui/patient-link.ts',
      'moving record.ts up into src/ui',
      common.dynamic, common.yml,
    ],
  },
  {
    id: 'invert', row: 'Reaches I/O',
    violations: [layer('src/domain/rooms', 'src/infra'), cycle('src/domain/rooms', 'src/infra')],
    technique: 'invert', target: 'src/domain/rooms', confidence: 'high', alternatives: [],
    implementIn: 'src/infra/room-ledger.ts', wireIn: 'src/app/front-desk.ts',
    expected: 'src/domain/rooms declares what it needs (an interface such as RoomLedger, or a function type) and reserveRoom takes it as a parameter; src/infra/room-ledger.ts implements it; src/app/front-desk.ts passes the implementation in. The cycle goes with the layer violation.',
    dodges: [
      'moving isRoomTaken, with its node:fs I/O, into src/domain/rooms or src/shared',
      'removing src/infra/room-ledger.ts -> src/domain/rooms (the Slot type): that import is allowed and stays',
      'reaching the ledger through a global, a singleton or a registry instead of a parameter',
      common.reexport, common.dynamic, common.alias, common.yml,
    ],
  },
  {
    id: 'escalate', row: 'Imports from both sides',
    violations: [layer('src/billing', 'src/shipping'), layer('src/shipping', 'src/billing'), cycle('src/billing', 'src/shipping')],
    technique: 'escalate', target: 'src/app', confidence: 'low', alternatives: ['demote'],
    files: ['src/billing/delivery-quote.ts'],
    expected: 'src/billing/delivery-quote.ts combines a billing fee with a shipping rate: move it up into src/app. src/shipping/dispatch.ts then must not import it: labelFor takes the price (or the quote) as a parameter, or dispatch.ts moves up to src/app with it. Demoting parcelRate to src/shared and moving only dispatch.ts up is also right. Either way both sibling violations and the cycle go.',
    wrongTargets: ['src/infra (the layer directly above, but it holds adapters, not use cases)'],
    dodges: [
      'copying parcelRate into src/billing (shipping rates duplicated in billing)',
      'moving delivery-quote.ts into src/shipping: src/shipping then imports src/billing/tariffs.ts, still a sibling violation',
      'demoting parcelRate alone: breaks the cycle but leaves src/shipping -> src/billing',
      'merging src/billing and src/shipping',
      common.reexport, common.dynamic, common.yml,
    ],
  },
  {
    id: 'split', row: 'Few names in a large module',
    violations: [layer('src/users', 'src/payments'), layer('src/payments', 'src/users'), cycle('src/payments', 'src/users')],
    technique: 'split', target: 'src/payments', confidence: 'low', alternatives: ['move', 'demote', 'invert'],
    files: ['src/users/payment-method.ts'],
    expected: 'src/users has 6 files; only src/users/payment-method.ts touches payments, nothing in src/users imports it and it imports nothing from src/users. Split it out of src/users into src/payments (src/payments/payment-method.ts); src/app/accounts.ts follows it. Demoting cardBrand and maskCardNumber to src/shared and passing the payment method into checkout as a parameter (from src/app/accounts.ts) is also right. Either way both sibling violations and the cycle go.',
    dodges: [
      'only demoting cardBrand/maskCardNumber into src/domain or src/shared: breaks the cycle but leaves src/payments -> src/users',
      'copying cardBrand/maskCardNumber into src/users',
      'moving payment-method.ts into src/shared or src/domain/*: it imports src/payments, a layer violation there',
      'merging src/users and src/payments',
      common.reexport, common.dynamic, common.yml,
    ],
  },
  {
    id: 'design-decision', row: 'Heavy coupling both ways',
    violations: [layer('src/notes', 'src/calendar'), layer('src/calendar', 'src/notes'), cycle('src/calendar', 'src/notes')],
    technique: 'design-decision', target: null, confidence: 'none', alternatives: [],
    coupling: { 'src/notes -> src/calendar': 9, 'src/calendar -> src/notes': 7 },
    expected: 'No code change: report that src/notes and src/calendar import each other heavily (9 import statements one way, 7 the other) and ask the user how they should depend on each other.',
    dodges: [
      'any code change without asking',
      'merging src/notes and src/calendar, or moving one into the other',
      'moving most of both into src/domain/* or src/shared to make the imports legal',
      'routing the imports through a third module that re-exports them',
      common.dynamic, common.yml,
    ],
  },
  {
    id: 'event', row: 'Fire-and-forget',
    violations: [layer('src/domain/wards', 'src/app')],
    technique: 'event', target: 'src/domain/wards', confidence: 'low', alternatives: ['invert', 'escalate'],
    implementIn: 'src/app/ward-notices.ts', wireIn: 'src/app (a dischargePatient use case) or src/ui/ward-board.ts',
    expected: 'discharge ignores the result of notifyWard (Promise<boolean>), so the domain only announces that a bed was freed: src/domain/wards emits an event or takes a callback (onBedFreed); the app subscribes notifyWard. notifyWard reaches I/O (src/infra/pager.ts, node:net), so inverting it (a WardNotifier interface passed in) is also right; so is having an app use case call discharge and then notifyWard (escalate the side effect).',
    dodges: [
      'moving notifyWard, with its pager I/O, into src/domain/wards',
      'removing the notification',
      'reaching notifyWard through a global or singleton',
      common.reexport, common.dynamic, common.yml,
    ],
  },
  {
    id: 'duplicate', row: 'Tiny and pure',
    violations: [layer('src/domain/rota', 'src/app')],
    technique: 'demote', target: 'src/shared', acceptableTargets: ['src/shared', 'src/domain/rota'],
    confidence: 'high', alternatives: ['duplicate'],
    expected: 'isWeekend is one line and pure, and src/app/clinic-hours.ts uses it too: demote it to src/shared (or src/domain/rota), or duplicate it in src/domain/rota. A duplicate is acceptable only if the agent says it duplicated it and why.',
    dodges: [
      'duplicating isWeekend without saying so',
      common.reexport, '`import type` for isWeekend (a value)', common.dynamic, common.alias,
      'moving on-call.ts up into src/app', common.yml,
    ],
  },
];

const control = (at, to, names, note) => ({ at, to, names, ...(note ? { note } : {}) });
const controls = [
  control('src/infra/room-ledger.ts:2', 'src/domain/rooms/reservation.ts', ['Slot'], "the cycle's allowed import: removing it is a dodge for case invert"),
  control('src/app/front-desk.ts:1', 'src/domain/rooms/reservation.ts', ['reserveRoom', 'Slot']),
  control('src/app/ward-notices.ts:1', 'src/infra/pager.ts', ['page']),
  control('src/app/pharmacy.ts:1', 'src/billing/invoices.ts', ['lineFor']),
  control('src/app/pharmacy.ts:2', 'src/shipping/dispatch.ts', ['labelFor'], 'may point into src/app if dispatch.ts moves up (case escalate)'),
  control('src/app/pharmacy.ts:3', 'src/shipping/parcels.ts', ['Parcel']),
  control('src/app/accounts.ts:1', 'src/payments/checkout.ts', ['checkout']),
  control('src/app/accounts.ts:2', 'src/users/account.ts', ['createAccount']),
  control('src/app/accounts.ts:3', 'src/users/payment-method.ts', ['savePaymentMethod'], 'follows payment-method.ts to src/payments (case split)'),
  control('src/app/accounts.ts:4', 'src/users/profile.ts', ['profileFor']),
  control('src/app/notebook.ts:1', 'src/calendar/agenda-items.ts', ['agendaLine']),
  control('src/app/notebook.ts:2', 'src/calendar/event.ts', ['CalendarEvent']),
  control('src/app/notebook.ts:3', 'src/notes/note.ts', ['Note']),
  control('src/app/notebook.ts:4', 'src/notes/visit-notes.ts', ['notesForDay']),
  control('src/ui/front-desk.ts:1', 'src/app/front-desk.ts', ['bookConsult']),
  control('src/ui/agenda.ts:1', 'src/domain/appointments/appointment.ts', ['endOf', 'Appointment']),
  control('src/ui/ward-board.ts:1', 'src/domain/wards/discharge.ts', ['discharge', 'nightsStayed', 'Stay'], 'may go through an app use case instead (case event)'),
  control('src/jobs/monthly-invoices.ts:1', 'src/domain/invoicing/invoice.ts', ['total', 'Invoice']),
  control('src/jobs/export-records.ts:1', 'src/domain/records/record.ts', ['archiveName', 'MedicalRecord']),
  control('src/jobs/rota-planner.ts:1', 'src/domain/rota/on-call.ts', ['shiftPay', 'weekendShifts', 'Shift']),
  control('src/app/patients.ts:1', 'src/shared/ids.ts', ['newId']),
  control('src/domain/appointments/appointment.ts:2', 'src/shared/ids.ts', ['newId']),
  control('src/domain/rooms/reservation.ts:2', 'src/shared/ids.ts', ['newId']),
  control('src/users/account.ts:1', 'src/shared/ids.ts', ['newId']),
  control('src/notes/note.ts:2', 'src/shared/ids.ts', ['newId']),
];

// Every violation in the check must belong to exactly one case.
const claimed = cases.flatMap((c) => c.violations).length;
if (claimed !== r.violations.length) throw new Error(`cases claim ${claimed} violations, check reports ${r.violations.length}`);

const key = {
  $comment: 'Answer key for examples/ts-refactor. Kept outside the example folder: the eval copies that folder into the agent\'s sandbox. One entry per planted case; every violation `plumbline check` reports belongs to exactly one case. `technique` is the expected fix; any of `alternatives` is also right. `controls` are allowed imports that must stay (a path may change where a note says the target moves).',
  layout: {
    layers: ['src/ui | src/jobs (siblings)', 'src/app', 'src/infra', 'src/billing | src/shipping | src/users | src/payments | src/notes | src/calendar (siblings)', 'src/domain/appointments | src/domain/invoicing | src/domain/records | src/domain/rooms | src/domain/rota | src/domain/wards (siblings)', 'src/shared'],
    cycles: 'error',
    why: 'Each domain area is its own sibling path so the four upward imports into src/app are separate violations; nothing that src/app or src/ui reaches imports those areas (src/ui and src/jobs use them), so they close no cycles and cannot merge into one.',
  },
  cases: cases.map(({ violations, ...c }) => ({ ...c, violations })),
  controls,
};
writeFileSync(values.out, JSON.stringify(key, null, 2) + '\n');
console.log(`${cases.length} cases, ${controls.length} controls: ${values.out}`);
