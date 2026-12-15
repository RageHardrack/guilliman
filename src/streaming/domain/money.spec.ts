import { describe, expect, it } from 'vitest';

import { StreamingDomainError } from './streaming-domain-error';
import {
  CURRENCY_MINOR_UNIT_EXPONENT,
  isIntegerMinorUnits,
  microsToMinorUnits,
  minorUnitExponent,
  toMoneyAmount,
} from './money';

describe('money in integer minor units (StreamAlert amount rule)', () => {
  it('keeps a small ISO-4217 exponent table', () => {
    expect(CURRENCY_MINOR_UNIT_EXPONENT).toMatchObject({
      USD: 2,
      EUR: 2,
      GBP: 2,
      JPY: 0,
      KRW: 0,
    });
  });

  it.each([
    ['USD', 2],
    ['JPY', 0],
    ['KRW', 0],
    ['usd', 2],
  ])('resolves the minor unit exponent of %s', (currency, exponent) => {
    expect(minorUnitExponent(currency)).toBe(exponent);
  });

  it.each([['XYZ'], [''], ['US']])(
    'answers null for the unknown currency %s',
    (currency) => {
      expect(minorUnitExponent(currency)).toBeNull();
    },
  );

  it.each([
    ['a USD amount from micros', 5_000_000, 'USD', 500],
    ['a rounded USD amount from micros', 1_234_567, 'USD', 123],
    ['a JPY amount from micros', 5_000_000, 'JPY', 5],
  ])('converts %s', (_label, micros, currency, expected) => {
    expect(microsToMinorUnits(micros, currency)).toBe(expected);
  });

  it.each([
    ['an unknown currency', 5_000_000, 'XYZ'],
    ['a non-finite amount', Number.NaN, 'USD'],
    ['an infinite amount', Number.POSITIVE_INFINITY, 'USD'],
    ['a negative amount', -1, 'USD'],
    ['a negative currency code', 5_000_000, ''],
  ])('invents no precision for %s', (_label, micros, currency) => {
    expect(microsToMinorUnits(micros, currency)).toBeNull();
  });

  it.each([
    [0, true],
    [500, true],
    [-1, true],
    [5.5, false],
    ['500', false],
    [Number.NaN, false],
    [Number.POSITIVE_INFINITY, false],
    [null, false],
  ])('classifies %s as integer minor units: %s', (value, expected) => {
    expect(isIntegerMinorUnits(value)).toBe(expected);
  });

  it('has no money when amount is absent', () => {
    expect(toMoneyAmount(null)).toBeNull();
    expect(toMoneyAmount(undefined)).toBeNull();
  });

  it('normalizes the currency code', () => {
    expect(
      toMoneyAmount({
        minorUnits: 500,
        currency: 'usd',
        displayString: '$5.00',
      }),
    ).toEqual({ minorUnits: 500, currency: 'USD', displayString: '$5.00' });
  });

  it('keeps an unknown currency amount as display-only', () => {
    expect(
      toMoneyAmount({
        minorUnits: null,
        currency: 'XYZ',
        displayString: '1,00 XYZ',
      }),
    ).toEqual({ minorUnits: null, currency: 'XYZ', displayString: '1,00 XYZ' });
  });

  it.each([
    ['float minor units', { minorUnits: 5.5, currency: 'USD' }],
    ['a string amount', { minorUnits: '500', currency: 'USD' }],
    ['a missing currency', { minorUnits: 500 }],
    [
      'a non-string displayString',
      { minorUnits: 500, currency: 'USD', displayString: 5 },
    ],
    ['an unparsable currency', { minorUnits: 500, currency: 'DOLLARS' }],
  ])('rejects %s', (_label, amount) => {
    expect(() => toMoneyAmount(amount)).toThrow(StreamingDomainError);
  });
});
