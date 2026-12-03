import { describe, expect, it } from 'vitest';

import { lastRucDigit } from './ruc-digit';

/** S4: the due-date digit is derived from the user's own RUC, never global. */
describe('lastRucDigit', () => {
  it('takes the last digit of a valid RUC', () => {
    expect(lastRucDigit('10705438233')).toBe(3);
    expect(lastRucDigit('10456789014')).toBe(4);
  });

  it('tolerates surrounding whitespace', () => {
    expect(lastRucDigit(' 20551234569 ')).toBe(9);
  });

  it('reports no digit for a missing or unusable RUC', () => {
    expect(lastRucDigit(null)).toBeNull();
    expect(lastRucDigit(undefined)).toBeNull();
    expect(lastRucDigit('')).toBeNull();
    expect(lastRucDigit('RUC-PENDIENTE')).toBeNull();
  });
});
