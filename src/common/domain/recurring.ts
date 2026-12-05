/**
 * Pure recurrence rules shared by the Phase D read tools (S5, S6). Like
 * `pen-conversion`, it knows nothing about NestJS, Prisma or HTTP, so
 * `tique_get_cash_flow` and `tique_get_recurring_payments` describe the same
 * recurring row the same way.
 *
 * The monthly factors mirror the convention already shipped in the product
 * (`tique`'s `SavingsCapacityCalculatorService.normalizeSubscriptionMonthly`),
 * so the MCP surface and the Tique UI never disagree about what a WEEKLY cost
 * is per month. A frequency the model does not know stays unconverted instead
 * of being guessed at.
 */

/** Minimum recurring row the rules need, whatever layer produced it. */
export interface RecurringRow {
  amount?: number | null;
  frequency?: string | null;
  customIntervalDays?: number | null;
}

/** Tique/product assumption for a CUSTOM recurrence with no usable interval. */
const CUSTOM_MONTH_DAYS = 30;

/** Round money the same way every other MCP read tool does (two decimals). */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * The amount of a recurring row expressed per month. A missing, zero or
 * negative amount contributes nothing: a cost that does not exist is not a
 * fixed cost.
 */
export function monthlyEquivalentAmount(row: RecurringRow): number {
  const amount = row.amount;

  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
    return 0;
  }

  const frequency = (row.frequency ?? '').trim().toUpperCase();

  switch (frequency) {
    case 'WEEKLY':
      return round2((amount * 52) / 12);
    case 'BIWEEKLY':
      return round2((amount * 26) / 12);
    case 'BIMONTHLY':
      return round2(amount / 2);
    case 'QUARTERLY':
      return round2(amount / 3);
    case 'SEMIANNUAL':
      return round2(amount / 6);
    case 'YEARLY':
      return round2(amount / 12);
    case 'CUSTOM': {
      const days =
        typeof row.customIntervalDays === 'number' &&
        Number.isFinite(row.customIntervalDays) &&
        row.customIntervalDays > 0
          ? row.customIntervalDays
          : CUSTOM_MONTH_DAYS;
      return round2((amount * CUSTOM_MONTH_DAYS) / days);
    }
    // MONTHLY and anything unknown: the amount is already per month.
    default:
      return round2(amount);
  }
}

/**
 * `fixedMonthlyCosts` (S5): the sum of the per-month amounts. Callers pass rows
 * already on the L5.2 money basis, so this stays a pure sum.
 */
export function sumMonthlyCosts(rows: RecurringRow[]): number {
  return round2(
    rows.reduce((total, row) => total + monthlyEquivalentAmount(row), 0),
  );
}

/**
 * `recurrence` (S6): what the spec asks for, readable. A CUSTOM recurrence
 * carries its own interval because `MONTHLY` would be a lie. A row with no
 * frequency at all reports `null`: transaction templates have no recurrence in
 * the schema (L2), and inventing one is worse than saying there is none.
 */
export function recurrenceLabel(
  row: Pick<RecurringRow, 'frequency' | 'customIntervalDays'>,
): string | null {
  const frequency = (row.frequency ?? '').trim().toUpperCase();

  if (!frequency) {
    return null;
  }

  if (frequency === 'CUSTOM') {
    const days = row.customIntervalDays;
    if (typeof days === 'number' && Number.isFinite(days) && days > 0) {
      return `CUSTOM_${days}D`;
    }
  }

  return frequency;
}
