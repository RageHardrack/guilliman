/**
 * Pure `YYYY-MM` window rule (S5). Kept out of the tool so the month math has
 * no NestJS, Prisma or HTTP in it, exactly like `pen-conversion` and
 * `recurring`. A bad window answers with a message instead of throwing, so the
 * caller decides which exception the transport should carry.
 */

/** A fiscal month key, `YYYY-MM` with a real month. */
const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** S5: the window `tique_get_cash_flow` falls back to when it gets no months. */
const DEFAULT_WINDOW_MONTHS = 6;

export interface MonthWindow {
  /** First month of the window, inclusive. */
  fromMonth: string;
  /** Last month of the window, inclusive. */
  toMonth: string;
  /** Every month key between them, inclusive, oldest first. */
  months: string[];
  /** First instant of `fromMonth`, UTC. */
  start: Date;
  /** First instant after `toMonth`, UTC: use `lt`, never `lte` a month end. */
  endExclusive: Date;
}

export type MonthWindowResult = { window: MonthWindow } | { error: string };

/** The `YYYY-MM` key of a `Date`, read in UTC. Callers bucket rows with it. */
export function monthKeyOf(instant: Date): string {
  const year = instant.getUTCFullYear();
  const month = String(instant.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/** First instant of the month the key names, UTC. */
function startOfMonth(monthKey: string): Date {
  const [year, month] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1));
}

/**
 * The server-local first and last instants of a `YYYY-MM` month: the calendar
 * the tax surfaces (`getMonthlyTaxChecklist` and `getTaxCalendar`, S8) bucket a
 * row with, so the two can never disagree about which month a payment belongs
 * to. `resolveMonthWindow` above is UTC on purpose: it builds its own range.
 */
export function localMonthRange(monthKey: string): {
  start: Date;
  endInclusive: Date;
} {
  const [year, month] = monthKey.split('-').map(Number);
  return {
    start: new Date(year, month - 1, 1),
    endInclusive: new Date(year, month, 0, 23, 59, 59),
  };
}

/**
 * The server-local `YYYY-MM-DD` day of an instant, read from the same calendar
 * `localMonthRange` buckets rows with. A due date is compared with it so an
 * evening in Lima on the due date still counts as that day instead of the next
 * UTC one.
 */
export function localDateKey(instant: Date): string {
  const year = String(instant.getFullYear()).padStart(4, '0');
  const month = String(instant.getMonth() + 1).padStart(2, '0');
  const day = String(instant.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Resolve a requested cash-flow window.
 *
 * - Both keys are optional; an omitted one is defaulted.
 * - With no `to_month` the window ends in the month `now` falls in (UTC), so
 *   "last 6 months" means the five previous ones plus the current, in progress.
 * - With no `from_month` the window is `DEFAULT_WINDOW_MONTHS` long, ending at
 *   `to_month`.
 * - A malformed key or an inverted window is refused before any read happens.
 */
export function resolveMonthWindow(
  input: { fromMonth?: string; toMonth?: string },
  now: Date,
): MonthWindowResult {
  const wantedFrom = input.fromMonth ?? '';
  const wantedTo = input.toMonth ?? '';

  // Tested through the regex directly: a rejected key is still quoted back to
  // the caller, and a type guard would narrow it away on the error path.
  if (wantedFrom && !MONTH_KEY.test(wantedFrom)) {
    return {
      error: `Periodo inválido "${wantedFrom}": usa el formato YYYY-MM.`,
    };
  }
  if (wantedTo && !MONTH_KEY.test(wantedTo)) {
    return {
      error: `Periodo inválido "${wantedTo}": usa el formato YYYY-MM.`,
    };
  }

  const toMonth = input.toMonth ?? monthKeyOf(now);
  const fromMonth =
    input.fromMonth ??
    monthKeyOf(
      new Date(
        Date.UTC(
          Number(toMonth.slice(0, 4)),
          Number(toMonth.slice(5, 7)) - 1 - (DEFAULT_WINDOW_MONTHS - 1),
          1,
        ),
      ),
    );

  const startMs = startOfMonth(fromMonth).getTime();
  const endMs = startOfMonth(toMonth).getTime();

  if (startMs > endMs) {
    return {
      error: `Ventana inválida: from_month "${fromMonth}" es posterior a to_month "${toMonth}".`,
    };
  }

  const months: string[] = [];
  let cursor = startMs;
  const lastMs = endMs;
  while (cursor <= lastMs) {
    const instant = new Date(cursor);
    months.push(monthKeyOf(instant));
    cursor = new Date(
      Date.UTC(instant.getUTCFullYear(), instant.getUTCMonth() + 1, 1),
    ).getTime();
  }

  return {
    window: {
      fromMonth,
      toMonth,
      months,
      start: new Date(startMs),
      endExclusive: new Date(
        Date.UTC(Number(toMonth.slice(0, 4)), Number(toMonth.slice(5, 7)), 1),
      ),
    },
  };
}
