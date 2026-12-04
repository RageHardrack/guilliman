/**
 * S4: the SUNAT filing table is keyed by the last digit of the contributor's
 * RUC. The digit is a per-user fact, never a global assumption: it derives
 * from `User.taxRuc`, and anything unusable means "no digit", which keeps the
 * generic day-20 fallback of the checklist instead of guessing a schedule.
 */
export function lastRucDigit(taxRuc: string | null | undefined): number | null {
  const last = (taxRuc || '').trim().slice(-1);
  return /^\d$/.test(last) ? Number(last) : null;
}
