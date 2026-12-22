import {
  LIMA_TIME_ZONE,
  zonedDateKey,
  zonedMonthRange,
} from './zoned-calendar';

/**
 * The fiscal year the fixed Lima calendar is living at `now` (D3, D4, D7).
 * Independent of the process TZ.
 */
export function currentLimaFiscalYear(now: Date = new Date()): number {
  return Number(zonedDateKey(now, LIMA_TIME_ZONE).slice(0, 4));
}

/**
 * The half-open Lima range of one fiscal year: `[YYYY-01-01T05:00Z, next
 * year)`. Callers filter with `gte`/`lt`.
 */
export function limaFiscalYearRange(fiscalYear: number): {
  start: Date;
  endExclusive: Date;
} {
  const year = String(fiscalYear).padStart(4, '0');
  const nextYear = String(fiscalYear + 1).padStart(4, '0');
  return {
    start: zonedMonthRange(`${year}-01`, LIMA_TIME_ZONE).start,
    endExclusive: zonedMonthRange(`${nextYear}-01`, LIMA_TIME_ZONE).start,
  };
}
