export const UIT_2026 = 5350;
export const DEDUCTION_FIXED_7_UIT = 7 * UIT_2026;
export const MAX_DEDUCTION_3_UIT = 3 * UIT_2026;

export const FOURTH_CATEGORY_ADVANCE_RATE = 0.08;

/**
 * S4/S8: the SUNAT monthly filing schedule is keyed by the last digit of the
 * user's RUC and lives in `sunat-due-dates.ts`, where `tique_get_tax_calendar`
 * reads it for any digit. The digit itself is a per-user fact (`User.taxRuc`),
 * never a global assumption.
 */
