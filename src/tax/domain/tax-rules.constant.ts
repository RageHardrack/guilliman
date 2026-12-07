export const UIT_2026 = 5350;
export const DEDUCTION_FIXED_7_UIT = 7 * UIT_2026;
export const MAX_DEDUCTION_3_UIT = 3 * UIT_2026;

export const FOURTH_CATEGORY_ADVANCE_RATE = 0.08;

/**
 * S2/D3: SUNAT's monthly filing minimum for 4th-category income, keyed by
 * fiscal year and resolved like the UIT table. A month whose Lima period has
 * already ended and whose PEN-converted 4th-category income stays at or below
 * this value requires no monthly filing, so `tique_get_tax_calendar` reports
 * `NOT_REQUIRED` instead of `PENDING`.
 *
 * 2026 = S/ 4,010, published by Superintendencia Resolution No.
 * 000390-2025/SUNAT. The value is deliberately not derived from `UIT_2026`:
 * 0.75 UIT would be 4,012.50, so the published amount keeps its own entry and
 * its legal source instead of a formula that would report the wrong number.
 * A year with no published minimum is absent from this table, so no exemption
 * is invented for it.
 */
export const FOURTH_CATEGORY_FILING_THRESHOLD_PEN_BY_YEAR: Readonly<
  Record<number, number>
> = {
  2026: 4010,
};

/**
 * S2/D3: the monthly filing minimum of `fiscalYear`, or `null` when SUNAT has
 * published none for that year. `null` means "no exemption": the caller keeps
 * the previous `PENDING` answer rather than guessing a value for the year.
 */
export function fourthCategoryFilingThreshold(
  fiscalYear: number,
): number | null {
  return FOURTH_CATEGORY_FILING_THRESHOLD_PEN_BY_YEAR[fiscalYear] ?? null;
}

/**
 * S4/S8: the SUNAT monthly filing schedule is keyed by the last digit of the
 * user's RUC and lives in `sunat-due-dates.ts`, where `tique_get_tax_calendar`
 * reads it for any digit. The digit itself is a per-user fact (`User.taxRuc`),
 * never a global assumption.
 */
