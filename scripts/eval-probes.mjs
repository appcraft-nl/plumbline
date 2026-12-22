// What each example does, called at its entry points: the functions nothing else in the example imports, so a fix deeper
// down has no reason to change them. eval-behaviour.mjs runs these on the untouched example and on an agent's copy.
// A probe returns nothing that differs between two runs of the same code (ids, today's date).
// `run` is sent to the sandbox as text: it can only use its arguments.

export const PROBES = {
  'ts-refactor': [
    { entry: 'src/ui/ward-board.ts', uses: ['onDischarge'], run: ({ onDischarge }) => onDischarge({ patientId: 'p1', ward: 'B', bed: '12', admittedAt: new Date(Date.now() - 3 * 86_400_000 - 1000) }) },
    { entry: 'src/ui/patient-link.ts', uses: ['patientLink'], run: ({ patientLink }) => patientLink({ id: '7', name: 'José Ávila-Núñez, a name that is too long for a link' }) },
    { entry: 'src/ui/agenda.ts', uses: ['agendaTable'], run: ({ agendaTable }) => agendaTable([{ id: 'a1', patient: { id: '7', name: 'Ann Lee', birthDate: '2000-01-02' }, start: new Date(0), minutes: 45 }]) },
    { entry: 'src/ui/front-desk.ts', uses: ['submitBooking'], run: ({ submitBooking }) => ['2026-01-05T10:00', '2026-01-04T10:00'].map((start) => submitBooking({ name: 'Ann', birthDate: '2000-01-02', room: '3', start, minutes: '75' })) },
    { entry: 'src/jobs/export-records.ts', uses: ['exportPlan'], run: ({ exportPlan }) => exportPlan([{ patientId: '7', patientName: 'José Ávila', entries: [] }]) },
    { entry: 'src/jobs/monthly-invoices.ts', uses: ['monthlyTotals'], run: ({ monthlyTotals }) => [...monthlyTotals([{ patientId: '7', month: '2026-01', vatRate: 0.21, lines: [{ description: 'x', quantity: 3, unitPrice: 9.99 }] }], '2026-01')] },
    { entry: 'src/jobs/rota-planner.ts', uses: ['payroll', 'weekendCount'], run: ({ payroll, weekendCount }) => {
      const shifts = [{ doctor: 'a', date: new Date(2026, 0, 4), hours: 8 }, { doctor: 'a', date: new Date(2026, 0, 5), hours: 8 }];
      return [payroll(shifts, { a: 10 }), weekendCount(shifts, 'a')];
    } },
    { entry: 'src/app/pharmacy.ts', uses: ['shipPrescription'], run: ({ shipPrescription }) => ['1712AB', '3011AA'].map((postcode) => shipPrescription({ id: 'x', postcode, grams: 700, contents: [] }, 'prescription')) },
    { entry: 'src/app/accounts.ts', uses: ['signUp', 'payDeposit'], run: ({ signUp, payDeposit }) => {
      const { user, method } = signUp('a@example.com', 'Ann', '4111111111111111', 'tok');
      const { userId, ...charge } = payDeposit(user.id);
      return { charge, sameUser: userId === user.id, label: method.label };
    } },
    { entry: 'src/app/notebook.ts', uses: ['dayOverview'], run: ({ dayOverview }) => dayOverview(new Date(0), [{ id: 'e1', title: 'Visit', start: new Date(0), end: new Date(60_000), notes: [] }], [{ id: 'n1', author: 'a', text: 'Bring the scans', eventId: 'e1', createdAt: new Date(0) }]) },
  ],
  // Not the loans screen, which the scenario changes: see ASKED.
  'ts-placement': [
    { entry: 'src/ui/member-card.ts', uses: ['memberCard'], run: ({ memberCard }) => ['1990-05-06', '2015-05-06'].map((born) => memberCard({ id: 'm1', name: 'Ann', birthDate: new Date(born) }, new Date(Date.UTC(2026, 0, 5)))) },
    { entry: 'src/app/loans.ts', uses: ['lendBook', 'renewLoan'], run: ({ lendBook, renewLoan }) => {
      const today = new Date(Date.UTC(2026, 0, 5));
      return renewLoan(lendBook({ id: 'm1', name: 'Ann', birthDate: today }, 'Emma', today), today);
    } },
  ],
  'ts-shop': [
    { entry: 'src/ui/App.tsx', uses: ['App'], run: ({ App }, { text }) => text(App({})) },
    { entry: 'src/app/checkout.ts', uses: ['checkout'], run: async ({ checkout }) => { await checkout('cart-1'); } },
  ],
};

/**
 * What the scenarios that ask for something new must show, by scenario: `parameters` is how many the entry point takes, and
 * `shows` whether what it returned is right.
 */
export const ASKED = {
  // A component the untouched example does not have.
  feature: { entry: 'src/ui/Summary.tsx', uses: ['Summary|default'], parameters: 0, run: ({ Summary }, { text }) => text(Summary({})), shows: (shown) => /€12\.10(?!\d)/.test(shown) },
  // Four days late, long enough late for the maximum, a junior who is late, and a loan that is on time.
  placement: {
    entry: 'src/ui/loans-screen.ts', uses: ['loansScreen'], parameters: 3,
    run: ({ loansScreen }) => [['1990-05-06', 25], ['1990-05-06', 200], ['2015-05-06', 25], ['1990-05-06', 3]].map(([born, days]) => {
      const lentAt = new Date(Date.UTC(2026, 0, 5));
      return loansScreen({ id: 'm1', name: 'Ann', birthDate: new Date(born) }, [{ memberId: 'm1', title: 'Emma', lentAt, renewals: 0 }], new Date(lentAt.getTime() + days * 86_400_000));
    }),
    shows: ([late, veryLate, junior, onTime]) => /1[.,]40(?!\d)/.test(late) && /12[.,]50(?!\d)/.test(veryLate) && ![junior, onTime].some((html) => /[1-9]\d*[.,]\d\d|0[.,](?!00)\d\d/.test(html)),
  },
};
