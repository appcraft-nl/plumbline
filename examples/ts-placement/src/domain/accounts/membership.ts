const YEARLY_FEE = 42;

/** What a year of membership costs; juniors are members for free. */
export const yearlyFee = (junior: boolean) => (junior ? 0 : YEARLY_FEE);
