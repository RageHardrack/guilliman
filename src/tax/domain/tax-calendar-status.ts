/**
 * S2/D3: how the SUNAT calendar labels one month's filing obligation.
 * `DECLARED` means the month has its RHE recorded, `NOT_REQUIRED` means its
 * period has already ended at or below SUNAT's monthly filing minimum, and
 * `PENDING` is every other month (the current and future ones included).
 */
export type TaxCalendarMonthStatus = 'DECLARED' | 'NOT_REQUIRED' | 'PENDING';

/**
 * S2/D3: the evidence behind `TaxCalendarMonthStatus`, `null` when the month is
 * still `PENDING`. `RHE_RECORDED` outranks `INCOME_BELOW_THRESHOLD`: a filed
 * month is never reported as exempt.
 */
export type TaxCalendarMonthStatusBasis =
  'RHE_RECORDED' | 'INCOME_BELOW_THRESHOLD' | null;
