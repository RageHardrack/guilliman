/**
 * Pure SUNAT buy-rate rule for an incoming income (S3, S1). It knows nothing
 * about NestJS, Prisma or HTTP, so both ingest paths (`POST /transactions` and
 * the stdio `tique_create_transaction`) decide the same way:
 *
 * - Only an `INCOME` on an account whose currency is USD gets an official rate.
 * - The rate is the SUNAT **compra** (buy) of the transaction date, in PEN per
 *   USD, exactly the semantics `pen-conversion` reads back (L3f).
 * - A rate the caller already sent is a manual override and always wins (L8).
 * - `EXPENSE`, `TRANSFER`, VES and PEN rows keep today's behavior: whatever the
 *   caller sent, and nothing when the caller sent nothing. That asymmetry is
 *   intentional — FX is captured on USD income only — and it has a price: a
 *   USD expense stores no rate unless the caller sent one, so money totals
 *   budget it by its raw amount through `penOrRawAmount` and the expense is
 *   under-counted in PEN until a rate exists for it.
 */

/** A caller-supplied rate is usable only when it is a finite positive number. */
export function hasUsableExchangeRate(
  exchangeRate: number | null | undefined,
): boolean {
  return (
    typeof exchangeRate === 'number' &&
    Number.isFinite(exchangeRate) &&
    exchangeRate > 0
  );
}

/**
 * The currency-independent half of the rule, so a caller can skip an account
 * read it could not use: nothing but an `INCOME` without a usable rate ever
 * needs to know an account currency or ask SUNAT.
 */
export function mayNeedSunatBuyRate(input: {
  type: string;
  exchangeRate?: number | null;
}): boolean {
  return input.type === 'INCOME' && !hasUsableExchangeRate(input.exchangeRate);
}

/** The full rule: only an `INCOME` on a USD account with no rate of its own. */
export function needsSunatBuyRate(input: {
  type: string;
  accountCurrency?: string | null;
  exchangeRate?: number | null;
}): boolean {
  return (
    mayNeedSunatBuyRate(input) &&
    (input.accountCurrency ?? '').trim().toUpperCase() === 'USD'
  );
}

/**
 * The `exchangeRate` to store for a transaction being created, or `null` when it
 * carries none. `fetchBuyRate` is the only side effect and it is called at most
 * once, only for a USD income whose date has no rate of its own. A lookup that
 * comes up empty — or a date that cannot be read — stores no rate: ingest is
 * never blocked by SUNAT being unreachable (best effort, L8).
 *
 * The caller passes the account currency it already has, or reads it through
 * `ResolveTransactionExchangeRateUseCase` so this stays free of any store.
 */
export async function exchangeRateForCreate(
  input: {
    type: string;
    accountCurrency?: string | null;
    exchangeRate?: number | null;
    date?: Date | string | number | null;
  },
  fetchBuyRate: (instant: Date) => Promise<number | null>,
): Promise<number | null> {
  const supplied = input.exchangeRate ?? null;

  if (!mayNeedSunatBuyRate({ ...input, exchangeRate: supplied })) {
    return supplied;
  }

  const instant = readInstant(input.date);
  if (!instant) {
    return supplied;
  }

  if (!needsSunatBuyRate({ ...input, exchangeRate: supplied })) {
    return supplied;
  }

  const resolved = await fetchBuyRate(instant);
  return resolved ?? supplied;
}

/**
 * The transaction instant: a `Date`, a parseable date string (the REST body
 * carries the ISO text, never a Date), or "now" when the caller sent no date.
 * `null` when the value cannot be read at all.
 */
function readInstant(
  value: Date | string | number | null | undefined,
): Date | null {
  if (value === undefined || value === null) {
    return new Date();
  }

  const instant = value instanceof Date ? value : new Date(value);
  return Number.isNaN(instant.getTime()) ? null : instant;
}
