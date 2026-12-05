import { describe, expect, it } from 'vitest';

import { sunatDueDate, sunatDueDateSource } from './sunat-due-dates';

/**
 * S8: the SUNAT monthly filing table is keyed by the last digit of the RUC, so
 * the calendar is digit-generic. The only table published so far is the 2026
 * digit-3 one, which moves here from `tax-rules.constant.ts` unchanged: every
 * other digit or year keeps the day-20 fallback the checklist already used.
 */
describe('SUNAT due dates (S8)', () => {
  it('keeps the verified 2026 digit-3 table intact', () => {
    expect(sunatDueDate(3, 2026, '2026-01')).toEqual({
      dueDate: '2026-02-18',
      source: 'SUNAT_TABLE',
    });
    expect(sunatDueDate(3, 2026, '2026-03')).toEqual({
      dueDate: '2026-04-20',
      source: 'SUNAT_TABLE',
    });
    expect(sunatDueDate(3, 2026, '2026-11')).toEqual({
      dueDate: '2026-12-18',
      source: 'SUNAT_TABLE',
    });
    expect(sunatDueDate(3, 2026, '2026-12')).toEqual({
      dueDate: '2027-01-20',
      source: 'SUNAT_TABLE',
    });
  });

  it('is digit-generic: a digit without a loaded table keeps the day-20 fallback', () => {
    expect(sunatDueDate(4, 2026, '2026-11')).toEqual({
      dueDate: '2026-11-20',
      source: 'GENERIC_DAY_20',
    });
    expect(sunatDueDate(0, 2026, '2026-01')).toEqual({
      dueDate: '2026-01-20',
      source: 'GENERIC_DAY_20',
    });
  });

  it('a year without a published table falls back for every digit', () => {
    expect(sunatDueDate(3, 2027, '2027-03')).toEqual({
      dueDate: '2027-03-20',
      source: 'GENERIC_DAY_20',
    });
    expect(sunatDueDate(null, 2026, '2026-11')).toEqual({
      dueDate: '2026-11-20',
      source: 'GENERIC_DAY_20',
    });
    expect(sunatDueDate(null, 2027, '2027-12')).toEqual({
      dueDate: '2027-12-20',
      source: 'GENERIC_DAY_20',
    });
  });

  it('reports which source a whole year uses for a digit', () => {
    expect(sunatDueDateSource(3, 2026)).toBe('SUNAT_TABLE');
    expect(sunatDueDateSource(4, 2026)).toBe('GENERIC_DAY_20');
    expect(sunatDueDateSource(null, 2026)).toBe('GENERIC_DAY_20');
    expect(sunatDueDateSource(3, 2027)).toBe('GENERIC_DAY_20');
  });
});
