/**
 * D10: the single 8% withholding suggestion rule. The threshold is always a
 * PEN amount and the boundary is strict: exactly S/ 1,500 suggests nothing.
 */
export const FOURTH_CATEGORY_WITHHOLDING_THRESHOLD_PEN = 1500;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function suggestFourthCategoryWithholding(penAmount: number): number {
  return penAmount > FOURTH_CATEGORY_WITHHOLDING_THRESHOLD_PEN
    ? round2(penAmount * 0.08)
    : 0;
}
