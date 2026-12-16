import { describe, expect, it } from 'vitest';

import { advanceDueDate } from '../../common/domain/recurrence';
import {
  advanceDayKey,
  expandRecurrenceInMonth,
  type RecurrenceSource,
} from './recurrence-expansion';

function source(overrides: Partial<RecurrenceSource> = {}): RecurrenceSource {
  return {
    nextDueDate: '2026-01-05',
    frequency: 'MONTHLY',
    customIntervalDays: null,
    isActive: true,
    ...overrides,
  };
}

function dayKeyOfDate(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

describe('recurrence expansion parity (Tique criterion 11, RecurrenceExpander.spec.ts)', () => {
  it('criterion 11 (Tique RecurrenceExpander.spec.ts:19): expands an inactive row to no days', () => {
    expect(
      expandRecurrenceInMonth(
        source({ frequency: 'WEEKLY', isActive: false }),
        2026,
        1,
      ),
    ).toEqual([]);
  });

  it('criterion 11 (Tique RecurrenceExpander.spec.ts:29): returns 4 or 5 days for a WEEKLY row', () => {
    const weekly = source({ frequency: 'WEEKLY', nextDueDate: '2026-01-05' });

    expect(expandRecurrenceInMonth(weekly, 2026, 1)).toEqual([
      '2026-01-05',
      '2026-01-12',
      '2026-01-19',
      '2026-01-26',
    ]);
    expect(expandRecurrenceInMonth(weekly, 2026, 2)).toEqual([
      '2026-02-02',
      '2026-02-09',
      '2026-02-16',
      '2026-02-23',
    ]);

    const fiveDayMonth = source({
      frequency: 'WEEKLY',
      nextDueDate: '2026-01-01',
    });
    expect(expandRecurrenceInMonth(fiveDayMonth, 2026, 1)).toEqual([
      '2026-01-01',
      '2026-01-08',
      '2026-01-15',
      '2026-01-22',
      '2026-01-29',
    ]);
  });

  it('criterion 11 (Tique RecurrenceExpander.spec.ts:58): returns one day for a MONTHLY row in every month it lands on', () => {
    const monthly = source({ frequency: 'MONTHLY', nextDueDate: '2026-01-15' });

    expect(expandRecurrenceInMonth(monthly, 2026, 1)).toEqual(['2026-01-15']);
    expect(expandRecurrenceInMonth(monthly, 2026, 4)).toEqual(['2026-04-15']);
  });

  it('criterion 11 (Tique RecurrenceExpander.spec.ts:69): returns one day only in its due month for a YEARLY row', () => {
    const yearly = source({ frequency: 'YEARLY', nextDueDate: '2026-03-10' });

    expect(expandRecurrenceInMonth(yearly, 2026, 3)).toEqual(['2026-03-10']);
    expect(expandRecurrenceInMonth(yearly, 2026, 4)).toEqual([]);
    expect(expandRecurrenceInMonth(yearly, 2027, 3)).toEqual(['2027-03-10']);
  });

  it('criterion 11 (Tique RecurrenceExpander.spec.ts:81): lands BIMONTHLY, QUARTERLY and SEMIANNUAL rows only on their months', () => {
    const bimonthly = source({
      frequency: 'BIMONTHLY',
      nextDueDate: '2026-01-20',
    });
    expect(expandRecurrenceInMonth(bimonthly, 2026, 2)).toEqual([]);
    expect(expandRecurrenceInMonth(bimonthly, 2026, 3)).toEqual(['2026-03-20']);

    const quarterly = source({
      frequency: 'QUARTERLY',
      nextDueDate: '2026-01-20',
    });
    expect(expandRecurrenceInMonth(quarterly, 2026, 2)).toEqual([]);
    expect(expandRecurrenceInMonth(quarterly, 2026, 4)).toEqual(['2026-04-20']);

    const semiannual = source({
      frequency: 'SEMIANNUAL',
      nextDueDate: '2026-01-20',
    });
    expect(expandRecurrenceInMonth(semiannual, 2026, 3)).toEqual([]);
    expect(expandRecurrenceInMonth(semiannual, 2026, 7)).toEqual([
      '2026-07-20',
    ]);
  });

  it('criterion 11 (Tique RecurrenceExpander.spec.ts:110): steps 30 days for CUSTOM without a positive interval', () => {
    const custom = source({
      frequency: 'CUSTOM',
      customIntervalDays: null,
      nextDueDate: '2026-01-01',
    });
    expect(expandRecurrenceInMonth(custom, 2026, 1)).toEqual([
      '2026-01-01',
      '2026-01-31',
    ]);

    const customShort = source({
      frequency: 'CUSTOM',
      customIntervalDays: 10,
      nextDueDate: '2026-01-01',
    });
    expect(expandRecurrenceInMonth(customShort, 2026, 1)).toEqual([
      '2026-01-01',
      '2026-01-11',
      '2026-01-21',
      '2026-01-31',
    ]);
  });

  it('criterion 11 (Tique RecurrenceExpander.spec.ts:134): returns no days when the next due date is after the selected month', () => {
    const future = source({
      frequency: 'MONTHLY',
      nextDueDate: '2026-05-10',
    });
    expect(expandRecurrenceInMonth(future, 2026, 4)).toEqual([]);
    expect(expandRecurrenceInMonth(future, 2026, 5)).toEqual(['2026-05-10']);
  });

  it('criterion 11 (Tique RecurrenceExpander.spec.ts:145): mirrors Guilliman month-end overflow on day 29-31 rows', () => {
    const monthEnd = source({
      frequency: 'MONTHLY',
      nextDueDate: '2026-01-31',
    });
    // January 31 + 1 month overflows to March 3 in a non-leap year, the same
    // exit Guilliman's advanceDueDate stores, so February has no occurrence.
    expect(expandRecurrenceInMonth(monthEnd, 2026, 2)).toEqual([]);
    expect(expandRecurrenceInMonth(monthEnd, 2026, 3)).toEqual(['2026-03-03']);
  });

  it('criterion 11 (Tique RecurrenceExpander.spec.ts:158): reads the start day in the session user zone', () => {
    const stamped = source({
      frequency: 'MONTHLY',
      nextDueDate: '2026-12-01T02:00:00.000Z',
    });
    expect(expandRecurrenceInMonth(stamped, 2026, 12, 'UTC')).toEqual([
      '2026-12-01',
    ]);
    expect(expandRecurrenceInMonth(stamped, 2026, 12, 'America/Lima')).toEqual([
      '2026-12-30',
    ]);
  });

  it('criterion 11 (Tique RecurrenceExpander.spec.ts:171): advances a calendar day key with the same rule as Guilliman', () => {
    expect(advanceDayKey('2026-01-05', 'WEEKLY')).toBe('2026-01-12');
    expect(advanceDayKey('2026-01-05', 'BIWEEKLY')).toBe('2026-01-19');
    expect(advanceDayKey('2026-01-31', 'MONTHLY')).toBe('2026-03-03');
    expect(advanceDayKey('2026-01-31', 'BIMONTHLY')).toBe('2026-03-31');
    expect(advanceDayKey('2026-01-31', 'QUARTERLY')).toBe('2026-05-01');
    expect(advanceDayKey('2026-01-15', 'SEMIANNUAL')).toBe('2026-07-15');
    expect(advanceDayKey('2024-02-29', 'YEARLY')).toBe('2025-03-01');
    expect(advanceDayKey('2026-01-01', 'CUSTOM', 10)).toBe('2026-01-11');
    expect(advanceDayKey('2026-01-01', 'CUSTOM', null)).toBe('2026-01-31');
  });

  it('criterion 11 (Tique RecurrenceExpander.spec.ts:201): pins advanceDayKey parity with Guilliman for overflow and custom intervals', () => {
    expect(advanceDayKey('2026-01-31', 'MONTHLY')).toBe('2026-03-03');
    expect(advanceDayKey('2024-02-29', 'YEARLY')).toBe('2025-03-01');
    expect(advanceDayKey('2026-12-31', 'BIMONTHLY')).toBe('2027-03-03');
    expect(advanceDayKey('2026-02-20', 'CUSTOM', 10)).toBe('2026-03-02');
    expect(advanceDayKey('2026-01-05', 'CUSTOM', 0)).toBe('2026-02-04');
    expect(advanceDayKey('2026-01-05', 'CUSTOM', null)).toBe('2026-02-04');
  });

  it('criterion 8: every day 29-31 in the monthly family lands on the day key advanceDueDate stores', () => {
    const frequencies = [
      'MONTHLY',
      'BIMONTHLY',
      'QUARTERLY',
      'SEMIANNUAL',
      'YEARLY',
    ] as const;
    const dueDays = ['2024-02-29', '2026-01-30', '2026-01-31', '2026-03-31'];

    for (const frequency of frequencies) {
      for (const dueDay of dueDays) {
        const stored = dayKeyOfDate(
          advanceDueDate(frequency, null, new Date(`${dueDay}T00:00:00.000Z`)),
        );
        expect(advanceDayKey(dueDay, frequency)).toBe(stored);
      }
    }
  });

  it('criterion 2: hard-caps expansion at 400 steps', () => {
    const ancientWeekly = source({
      frequency: 'WEEKLY',
      nextDueDate: '2018-01-01',
    });

    // 400 weekly steps from 2018-01-01 never reach January 2026.
    expect(expandRecurrenceInMonth(ancientWeekly, 2026, 1)).toEqual([]);
  });

  it('criterion 11: an empty zone falls back to UTC and a bare day key keeps its day', () => {
    expect(
      expandRecurrenceInMonth(
        source({ nextDueDate: '2026-01-31' }),
        2026,
        1,
        null,
      ),
    ).toEqual(['2026-01-31']);
    expect(
      expandRecurrenceInMonth(
        source({ nextDueDate: '2026-01-31T05:00:00.000Z' }),
        2026,
        1,
        'America/Lima',
      ),
    ).toEqual(['2026-01-31']);
  });
});
