import { StreamingDomainError } from './streaming-domain-error';

/**
 * ISO-4217 minor-unit exponents. Money never travels as a float: a platform
 * amount is converted to integer minor units of its own currency, and a
 * currency outside this table keeps `minorUnits: null` plus the platform's own
 * display string, so no precision is invented.
 */
export const CURRENCY_MINOR_UNIT_EXPONENT: Readonly<Record<string, number>> = {
  USD: 2,
  EUR: 2,
  GBP: 2,
  PEN: 2,
  MXN: 2,
  CAD: 2,
  AUD: 2,
  BRL: 2,
  ARS: 2,
  COP: 2,
  CLP: 0,
  JPY: 0,
  KRW: 0,
};

const CURRENCY_CODE = /^[A-Za-z]{3}$/;

export interface MoneyAmount {
  /** Integer minor units, or null when the exponent of the currency is unknown. */
  readonly minorUnits: number | null;
  /** ISO-4217 code as sent by the platform, normalized to upper case. */
  readonly currency: string;
  /** The platform's own rendering, e.g. `$5.00`; never parsed back. */
  readonly displayString: string | null;
}

/** Exponent of the currency, or null when the table does not know it. */
export function minorUnitExponent(currency: string): number | null {
  if (typeof currency !== 'string') {
    return null;
  }
  const code = currency.trim().toUpperCase();
  if (!CURRENCY_CODE.test(code)) {
    return null;
  }
  const exponent = CURRENCY_MINOR_UNIT_EXPONENT[code];

  return exponent === undefined ? null : exponent;
}

/**
 * Converts a platform amount in micros to integer minor units, as the spec
 * states: `minorUnits = round(amountMicros / 10^(6 - exponent))`. An unknown
 * currency, or an amount that is not a usable non-negative number, answers
 * null instead of a guess.
 */
export function microsToMinorUnits(
  amountMicros: number,
  currency: string,
): number | null {
  if (
    typeof amountMicros !== 'number' ||
    !Number.isFinite(amountMicros) ||
    amountMicros < 0
  ) {
    return null;
  }
  const exponent = minorUnitExponent(currency);
  if (exponent === null) {
    return null;
  }

  return Math.round(amountMicros / 10 ** (6 - exponent));
}

export function isIntegerMinorUnits(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/**
 * Validates the amount of a stream alert at the domain boundary. Absent means
 * "no money on this alert" (`null`); anything present but malformed throws, so
 * a bad adapter conversion fails loudly instead of rendering a wrong amount.
 */
export function toMoneyAmount(value: unknown): MoneyAmount | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== 'object') {
    throw new StreamingDomainError(
      'Stream alert amount must be an object or null',
    );
  }
  const candidate = value as {
    minorUnits?: unknown;
    currency?: unknown;
    displayString?: unknown;
  };
  const { minorUnits, currency, displayString } = candidate;
  let normalizedMinorUnits: number | null = null;
  if (minorUnits !== null && minorUnits !== undefined) {
    if (!isIntegerMinorUnits(minorUnits)) {
      throw new StreamingDomainError(
        'Stream alert amount minorUnits must be an integer or null',
      );
    }
    normalizedMinorUnits = minorUnits;
  }
  if (typeof currency !== 'string' || !CURRENCY_CODE.test(currency.trim())) {
    throw new StreamingDomainError(
      'Stream alert amount currency must be an ISO-4217 code',
    );
  }
  if (
    displayString !== null &&
    displayString !== undefined &&
    typeof displayString !== 'string'
  ) {
    throw new StreamingDomainError(
      'Stream alert amount displayString must be a string or null',
    );
  }

  return {
    minorUnits: normalizedMinorUnits,
    currency: currency.trim().toUpperCase(),
    displayString: displayString ?? null,
  };
}
