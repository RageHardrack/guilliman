/**
 * D6: the SUNAT payment classification of an expense transaction. Pure
 * TypeScript, Prisma-free.
 */
export type TaxPaymentConcept =
  'FOURTH_CATEGORY_ADVANCE' | 'ANNUAL_REGULARIZATION' | 'FINE' | 'OTHER';

export const TAX_PAYMENT_CONCEPTS: readonly TaxPaymentConcept[] = [
  'FOURTH_CATEGORY_ADVANCE',
  'ANNUAL_REGULARIZATION',
  'FINE',
  'OTHER',
];

const MONTHLY_PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;
const ANNUAL_PERIOD = /^\d{4}$/;

export function isTaxPaymentConcept(
  value: unknown,
): value is TaxPaymentConcept {
  return (
    typeof value === 'string' &&
    (TAX_PAYMENT_CONCEPTS as readonly string[]).includes(value)
  );
}

/**
 * Validates the `(concept, period)` pair with the exact D6 messages. Returns
 * `null` when the pair is valid (including both null/absent).
 */
export function validateTaxPaymentPair(
  concept: TaxPaymentConcept | null | undefined,
  period: string | null | undefined,
): string | null {
  const hasNonEmptyPeriod = typeof period === 'string' && period.length > 0;

  if (hasNonEmptyPeriod && (concept === null || concept === undefined)) {
    return 'taxPaymentPeriod requires taxPaymentConcept';
  }

  if (concept === null || concept === undefined) {
    return null;
  }

  if (concept === 'FOURTH_CATEGORY_ADVANCE') {
    if (typeof period !== 'string' || !MONTHLY_PERIOD.test(period)) {
      return 'taxPaymentPeriod must use the format YYYY-MM for FOURTH_CATEGORY_ADVANCE';
    }
    return null;
  }

  if (concept === 'ANNUAL_REGULARIZATION') {
    if (typeof period !== 'string' || !ANNUAL_PERIOD.test(period)) {
      return 'taxPaymentPeriod must use the format YYYY for ANNUAL_REGULARIZATION';
    }
    return null;
  }

  if (period !== null && period !== undefined) {
    if (
      typeof period !== 'string' ||
      !(ANNUAL_PERIOD.test(period) || MONTHLY_PERIOD.test(period))
    ) {
      return 'taxPaymentPeriod must use the format YYYY or YYYY-MM';
    }
  }

  return null;
}
