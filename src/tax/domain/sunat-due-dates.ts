/**
 * S8: SUNAT's monthly filing schedule is keyed by the last digit of the
 * contributor's RUC, so it is data, not a business rule. Only the 2026
 * digit-3 table is verified and published here; every other digit or year
 * answers with the generic day-20 fallback the monthly checklist already
 * used, and says so through `source` instead of inventing a deadline nobody
 * loaded. Adding a digit's published table is a data change only.
 */
export type SunatDueDateSource = 'SUNAT_TABLE' | 'GENERIC_DAY_20';

/**
 * Indicative SUNAT monthly filing schedule: fiscal year, then the last digit
 * of the RUC, then the `YYYY-MM` period being filed. The period's own month is
 * the month declared (so `2026-12` is filed in `2027-01`).
 */
const SUNAT_DUE_DATES: Readonly<
  Record<number, Readonly<Record<number, Readonly<Record<string, string>>>>>
> = {
  2026: {
    3: {
      '2026-01': '2026-02-18',
      '2026-02': '2026-03-18',
      '2026-03': '2026-04-20',
      '2026-04': '2026-05-19',
      '2026-05': '2026-06-18',
      '2026-06': '2026-07-20',
      '2026-07': '2026-08-19',
      '2026-08': '2026-09-18',
      '2026-09': '2026-10-20',
      '2026-10': '2026-11-19',
      '2026-11': '2026-12-18',
      '2026-12': '2027-01-20',
    },
  },
};

export interface SunatDueDate {
  /** Due date of the period, `YYYY-MM-DD`. */
  dueDate: string;
  /** Whether the date comes from a published table or the day-20 default. */
  source: SunatDueDateSource;
}

/** The table published for that digit and year, or `null` when none is. */
function publishedTable(
  rucLastDigit: number | null,
  fiscalYear: number,
): Readonly<Record<string, string>> | null {
  if (rucLastDigit === null) {
    return null;
  }
  return SUNAT_DUE_DATES[fiscalYear]?.[rucLastDigit] ?? null;
}

/** Which source a whole fiscal year uses for that RUC digit. */
export function sunatDueDateSource(
  rucLastDigit: number | null,
  fiscalYear: number,
): SunatDueDateSource {
  return publishedTable(rucLastDigit, fiscalYear)
    ? 'SUNAT_TABLE'
    : 'GENERIC_DAY_20';
}

/**
 * Due date of a `YYYY-MM` period for that RUC digit, with its source. The
 * fallback keeps the exact shape the checklist has always reported, so a digit
 * or year without a table never gets a guessed SUNAT date.
 */
export function sunatDueDate(
  rucLastDigit: number | null,
  fiscalYear: number,
  period: string,
): SunatDueDate {
  const fromTable = publishedTable(rucLastDigit, fiscalYear)?.[period];
  if (fromTable) {
    return { dueDate: fromTable, source: 'SUNAT_TABLE' };
  }
  return { dueDate: `${period}-20`, source: 'GENERIC_DAY_20' };
}
