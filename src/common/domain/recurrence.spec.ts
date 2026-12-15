import { describe, expect, it } from 'vitest';

import { advanceDueDate } from './recurrence';

const from = (iso: string): Date => new Date(`${iso}T00:00:00.000Z`);
const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

describe('advanceDueDate (criterion 8)', () => {
  it('steps weekly, biweekly, bimonthly, quarterly, semiannual and yearly exactly as the subscription did', () => {
    expect(dayOf(advanceDueDate('WEEKLY', null, from('2026-08-01')))).toBe(
      '2026-08-08',
    );
    expect(dayOf(advanceDueDate('BIWEEKLY', null, from('2026-08-01')))).toBe(
      '2026-08-15',
    );
    expect(dayOf(advanceDueDate('MONTHLY', null, from('2026-08-15')))).toBe(
      '2026-09-15',
    );
    expect(dayOf(advanceDueDate('BIMONTHLY', null, from('2026-08-01')))).toBe(
      '2026-10-01',
    );
    expect(dayOf(advanceDueDate('QUARTERLY', null, from('2026-08-01')))).toBe(
      '2026-11-01',
    );
    expect(dayOf(advanceDueDate('SEMIANNUAL', null, from('2026-08-01')))).toBe(
      '2027-02-01',
    );
    expect(dayOf(advanceDueDate('YEARLY', null, from('2026-08-01')))).toBe(
      '2027-08-01',
    );
  });

  it('steps CUSTOM by its interval and falls back to 30 days when the interval is missing or non-positive', () => {
    expect(dayOf(advanceDueDate('CUSTOM', 45, from('2026-08-01')))).toBe(
      '2026-09-15',
    );
    expect(dayOf(advanceDueDate('CUSTOM', null, from('2026-08-01')))).toBe(
      '2026-08-31',
    );
    expect(dayOf(advanceDueDate('CUSTOM', undefined, from('2026-08-01')))).toBe(
      '2026-08-31',
    );
    expect(dayOf(advanceDueDate('CUSTOM', 0, from('2026-08-01')))).toBe(
      '2026-08-31',
    );
    expect(dayOf(advanceDueDate('CUSTOM', -5, from('2026-08-01')))).toBe(
      '2026-08-31',
    );
  });

  it('pins the base Date-overflow results for month-end and leap dates (d77c169)', () => {
    // Expected values observed from the pre-existing Subscription.calculateNextDueDate
    // at base commit d77c169; they are pinned, not assumed.
    expect(dayOf(advanceDueDate('MONTHLY', null, from('2026-01-31')))).toBe(
      '2026-03-03',
    );
    expect(dayOf(advanceDueDate('MONTHLY', null, from('2024-01-31')))).toBe(
      '2024-03-02',
    );
    expect(dayOf(advanceDueDate('MONTHLY', null, from('2026-12-31')))).toBe(
      '2027-01-31',
    );
    expect(dayOf(advanceDueDate('YEARLY', null, from('2024-02-29')))).toBe(
      '2025-03-01',
    );
    expect(dayOf(advanceDueDate('BIMONTHLY', null, from('2026-01-31')))).toBe(
      '2026-03-31',
    );
    expect(dayOf(advanceDueDate('CUSTOM', 30, from('2026-02-28')))).toBe(
      '2026-03-30',
    );
  });

  it('does not mutate the input date', () => {
    const start = from('2026-08-15');
    const next = advanceDueDate('MONTHLY', null, start);

    expect(dayOf(start)).toBe('2026-08-15');
    expect(next).not.toBe(start);
  });
});
