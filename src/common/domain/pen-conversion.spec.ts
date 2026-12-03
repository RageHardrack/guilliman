import { describe, expect, it } from 'vitest';

import { penOrRawAmount, toPenAmount } from './pen-conversion';

/**
 * L3f: the single PEN-conversion rule shared by the MCP tools (S2) and the
 * tax engine (S4). PEN accounts are already PEN; USD accounts convert only
 * with a stored PEN-per-USD exchangeRate; everything else (VES rows with
 * their VES/USD semantics, USD rows without a rate) stays unconverted.
 */
describe('toPenAmount (L3f)', () => {
  it('returns the raw amount for a PEN account', () => {
    expect(toPenAmount({ accountCurrency: 'PEN', amount: 12345.99 })).toBe(
      12345.99,
    );
  });

  it('keeps the PEN amount even when a PEN account stores an exchangeRate', () => {
    expect(
      toPenAmount({ accountCurrency: 'PEN', amount: 100, exchangeRate: 3.4 }),
    ).toBe(100);
  });

  it('converts a USD account amount with the stored PEN-per-USD rate', () => {
    expect(
      toPenAmount({ accountCurrency: 'USD', amount: 600, exchangeRate: 3.398 }),
    ).toBe(2038.8);
    expect(
      toPenAmount({ accountCurrency: 'USD', amount: 600, exchangeRate: 3.455 }),
    ).toBe(2073.0);
  });

  it('rounds the converted amount to two decimals', () => {
    expect(
      toPenAmount({
        accountCurrency: 'USD',
        amount: 333.33,
        exchangeRate: 3.8,
      }),
    ).toBe(1266.65); // 1266.654
  });

  it('does not convert a USD account without a usable rate', () => {
    expect(toPenAmount({ accountCurrency: 'USD', amount: 600 })).toBeNull();
    expect(
      toPenAmount({ accountCurrency: 'USD', amount: 600, exchangeRate: null }),
    ).toBeNull();
    expect(
      toPenAmount({ accountCurrency: 'USD', amount: 600, exchangeRate: 0 }),
    ).toBeNull();
  });

  it('does not convert VES rows: their rate is VES per USD, not PEN (L3f)', () => {
    expect(
      toPenAmount({
        accountCurrency: 'VES',
        amount: 800,
        exchangeRate: 791.66,
      }),
    ).toBeNull();
  });

  it('does not convert when the account is unknown', () => {
    expect(toPenAmount({ amount: 600, exchangeRate: 3.398 })).toBeNull();
  });

  it('penOrRawAmount falls back to the raw amount when unconvertible (L5.2)', () => {
    expect(penOrRawAmount({ accountCurrency: 'PEN', amount: 50 })).toBe(50);
    expect(
      penOrRawAmount({
        accountCurrency: 'USD',
        amount: 600,
        exchangeRate: 3.398,
      }),
    ).toBe(2038.8);
    expect(penOrRawAmount({ accountCurrency: 'USD', amount: 600 })).toBe(600);
    expect(
      penOrRawAmount({
        accountCurrency: 'VES',
        amount: 800,
        exchangeRate: 791.66,
      }),
    ).toBe(800);
  });
});
