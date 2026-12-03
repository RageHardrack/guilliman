/**
 * Pure PEN-conversion rule shared by the MCP read tools (S2, L5.2) and the
 * tax engine (S4). It knows nothing about NestJS or Prisma (L3f):
 *
 * - A PEN account holds PEN already: `amountPEN` is the raw amount.
 * - A USD account converts with the stored exchangeRate, which for USD rows
 *   is the SUNAT buy rate in PEN per USD (S1): `amount × rate`, rounded to
 *   two decimals.
 * - Anything else stays unconverted: VES rows keep their historical
 *   VES-per-USD rate semantics, and a USD row without a stored rate has no
 *   usable conversion. Callers that must total money then fall back to the
 *   raw amount (`penOrRawAmount`, L5.2), which preserves today's behavior.
 */

/** Minimum row shape the conversion needs, whatever layer produced it. */
export interface PenConvertible {
  amount: number;
  exchangeRate?: number | null;
  /** Account currency, flat (already read) or nested in an included account. */
  accountCurrency?: string | null;
  account?: { currency?: string | null } | null;
}

/**
 * PEN value of a row, or `null` when no conversion applies (L3f).
 */
export function toPenAmount(row: PenConvertible): number | null {
  const currency = row.accountCurrency ?? row.account?.currency;

  if (currency === 'PEN') {
    return row.amount;
  }

  if (
    currency === 'USD' &&
    typeof row.exchangeRate === 'number' &&
    row.exchangeRate > 0
  ) {
    return Math.round(row.amount * row.exchangeRate * 100) / 100;
  }

  return null;
}

/**
 * Money totals need a number: the converted PEN amount when the row carries
 * a usable rate, otherwise the raw amount as it is summed today (L5.2).
 */
export function penOrRawAmount(row: PenConvertible): number {
  return toPenAmount(row) ?? row.amount;
}
