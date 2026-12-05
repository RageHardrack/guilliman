import { describe, expect, it } from 'vitest';

import {
  monthlyEquivalentAmount,
  recurrenceLabel,
  sumMonthlyCosts,
} from './recurring';

/**
 * S5/S6: the recurrence rule shared by `tique_get_cash_flow.fixedMonthlyCosts`
 * and `tique_get_recurring_payments.recurrence`. The monthly factors mirror the
 * product convention already in Tique
 * (`SavingsCapacityCalculatorService.normalizeSubscriptionMonthly`) so the two
 * surfaces never disagree about what a WEEKLY cost is per month.
 */
describe('monthlyEquivalentAmount (S5 fixedMonthlyCosts)', () => {
  it('passes MONTHLY through unchanged', () => {
    expect(monthlyEquivalentAmount({ amount: 100, frequency: 'MONTHLY' })).toBe(
      100,
    );
  });

  it('normalizes WEEKLY as amount * 52 / 12', () => {
    expect(monthlyEquivalentAmount({ amount: 100, frequency: 'WEEKLY' })).toBe(
      433.33,
    );
  });

  it('normalizes BIWEEKLY as amount * 26 / 12', () => {
    expect(
      monthlyEquivalentAmount({ amount: 100, frequency: 'BIWEEKLY' }),
    ).toBe(216.67);
  });

  it('divides BIMONTHLY, QUARTERLY, SEMIANNUAL and YEARLY', () => {
    expect(
      monthlyEquivalentAmount({ amount: 100, frequency: 'BIMONTHLY' }),
    ).toBe(50);
    expect(
      monthlyEquivalentAmount({ amount: 100, frequency: 'QUARTERLY' }),
    ).toBe(33.33);
    expect(
      monthlyEquivalentAmount({ amount: 120, frequency: 'SEMIANNUAL' }),
    ).toBe(20);
    expect(monthlyEquivalentAmount({ amount: 1200, frequency: 'YEARLY' })).toBe(
      100,
    );
  });

  it('treats CUSTOM as 30 days per month over its own interval', () => {
    expect(
      monthlyEquivalentAmount({
        amount: 90,
        frequency: 'CUSTOM',
        customIntervalDays: 15,
      }),
    ).toBe(180);
    expect(
      monthlyEquivalentAmount({
        amount: 90,
        frequency: 'CUSTOM',
        customIntervalDays: 90,
      }),
    ).toBe(30);
  });

  it('falls back to 30 days when CUSTOM has no usable interval', () => {
    expect(
      monthlyEquivalentAmount({
        amount: 90,
        frequency: 'CUSTOM',
        customIntervalDays: null,
      }),
    ).toBe(90);
    expect(
      monthlyEquivalentAmount({
        amount: 90,
        frequency: 'CUSTOM',
        customIntervalDays: 0,
      }),
    ).toBe(90);
  });

  it('keeps an unknown frequency as-is instead of guessing', () => {
    expect(monthlyEquivalentAmount({ amount: 100, frequency: 'DAILY' })).toBe(
      100,
    );
    expect(monthlyEquivalentAmount({ amount: 100 })).toBe(100);
  });

  it('ignores a non-positive or missing amount', () => {
    expect(monthlyEquivalentAmount({ amount: 0, frequency: 'WEEKLY' })).toBe(0);
    expect(monthlyEquivalentAmount({ amount: null, frequency: 'WEEKLY' })).toBe(
      0,
    );
    expect(monthlyEquivalentAmount({ amount: -50, frequency: 'YEARLY' })).toBe(
      0,
    );
  });
});

describe('sumMonthlyCosts (S5 fixedMonthlyCosts)', () => {
  it('sums the monthly equivalents rounded to two decimals', () => {
    expect(
      sumMonthlyCosts([
        { amount: 100, frequency: 'MONTHLY' },
        { amount: 100, frequency: 'WEEKLY' },
        { amount: 100, frequency: 'BIWEEKLY' },
        { amount: 100, frequency: 'BIMONTHLY' },
        { amount: 100, frequency: 'QUARTERLY' },
        { amount: 120, frequency: 'SEMIANNUAL' },
        { amount: 1200, frequency: 'YEARLY' },
      ]),
    ).toBe(953.33);
  });

  it('returns 0 for no rows', () => {
    expect(sumMonthlyCosts([])).toBe(0);
  });
});

describe('recurrenceLabel (S6 recurrence)', () => {
  it('reports the frequency as stored', () => {
    expect(recurrenceLabel({ frequency: 'MONTHLY' })).toBe('MONTHLY');
    expect(recurrenceLabel({ frequency: 'YEARLY' })).toBe('YEARLY');
  });

  it('makes a CUSTOM interval readable', () => {
    expect(
      recurrenceLabel({ frequency: 'CUSTOM', customIntervalDays: 15 }),
    ).toBe('CUSTOM_15D');
  });

  it('says NOTHING when there is no recurrence to report', () => {
    expect(recurrenceLabel({})).toBeNull();
    expect(recurrenceLabel({ frequency: undefined })).toBeNull();
    expect(recurrenceLabel({ frequency: '  ' })).toBeNull();
  });
});
