/**
 * One recurrence advance rule shared by every recurring row (`Subscription` and
 * `RecurringIncome`). Pure TypeScript: no NestJS, no Prisma, no HTTP.
 *
 * The month-based steps keep JavaScript's `Date` overflow (`setUTCMonth`),
 * which is the rule the product already shipped: a due date on day 31 lands on
 * the first days of the month after the short one. Tique's `RecurrenceExpander`
 * mirrors this exit so a forecast date can never disagree with the date a real
 * `receive`/`pay` stores.
 */

export type RecurrenceFrequency =
  | 'WEEKLY'
  | 'BIWEEKLY'
  | 'MONTHLY'
  | 'BIMONTHLY'
  | 'QUARTERLY'
  | 'SEMIANNUAL'
  | 'YEARLY'
  | 'CUSTOM';

/** A CUSTOM recurrence with no usable interval steps 30 days. */
const CUSTOM_DEFAULT_DAYS = 30;

/**
 * The next due date of a recurring row: a fresh `Date` advanced by one step of
 * `frequency` from `from`, never mutating the input.
 */
export function advanceDueDate(
  frequency: RecurrenceFrequency,
  customIntervalDays: number | null | undefined,
  from: Date,
): Date {
  const current = new Date(from);
  const next = new Date(current);

  if (frequency === 'WEEKLY') {
    next.setUTCDate(next.getUTCDate() + 7);
  } else if (frequency === 'BIWEEKLY') {
    next.setUTCDate(next.getUTCDate() + 14);
  } else if (frequency === 'BIMONTHLY') {
    next.setUTCMonth(next.getUTCMonth() + 2);
  } else if (frequency === 'QUARTERLY') {
    next.setUTCMonth(next.getUTCMonth() + 3);
  } else if (frequency === 'SEMIANNUAL') {
    next.setUTCMonth(next.getUTCMonth() + 6);
  } else if (frequency === 'YEARLY') {
    next.setUTCFullYear(next.getUTCFullYear() + 1);
  } else if (frequency === 'CUSTOM') {
    const days =
      customIntervalDays && customIntervalDays > 0
        ? customIntervalDays
        : CUSTOM_DEFAULT_DAYS;
    next.setUTCDate(next.getUTCDate() + days);
  } else {
    // Default: MONTHLY
    next.setUTCMonth(next.getUTCMonth() + 1);
  }

  return next;
}
