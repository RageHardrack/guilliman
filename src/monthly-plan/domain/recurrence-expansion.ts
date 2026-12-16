/**
 * Pure port of Tique's `RecurrenceExpander` on calendar day keys
 * (`tique/src/core/services/RecurrenceExpander.ts`). It knows nothing about
 * NestJS, Prisma or HTTP and consumes the shared Guilliman rules:
 *
 * - `advanceDueDate` is the single recurrence step (`common/domain/recurrence.ts`),
 *   so a forecast day can never disagree with the date a real `pay`/`receive`
 *   stores, month-end overflow included.
 * - `zonedDateKey` reads an instant in the owner's zone (`zoned-calendar.ts`),
 *   so the starting day is the day the owner lives in.
 *
 * The hard cap of 400 steps and the UTC calendar-day arithmetic mirror Tique
 * exactly (spec semantics 2).
 */
import { isIanaTimezone } from '../../users/domain/iana-timezone';
import {
  resolveUserTimeZone,
  zonedDateKey,
} from '../../common/domain/zoned-calendar';
import {
  advanceDueDate,
  type RecurrenceFrequency,
} from '../../common/domain/recurrence';

/** Minimum recurring row the expansion reads, from a subscription or income. */
export interface RecurrenceSource {
  /** Stored due instant or a bare `YYYY-MM-DD` day key. */
  nextDueDate: Date | string | null | undefined;
  frequency?: RecurrenceFrequency | null;
  customIntervalDays?: number | null;
  isActive: boolean;
}

const MAX_STEPS = 400;
const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function pad(value: number, length = 2): string {
  return String(value).padStart(length, '0');
}

/**
 * The owner's zone for one call: `null`/omitted means UTC, and an unusable id
 * falls back to UTC instead of throwing inside a report (same rule as Tique's
 * `ZonedCalendar.resolveZone`).
 */
export function resolvePlanTimeZone(timezone?: string | null): string {
  const resolved = resolveUserTimeZone(timezone ?? null);
  return isIanaTimezone(resolved) ? resolved : 'UTC';
}

/**
 * The `YYYY-MM-DD` calendar day of an instant in the owner's zone, matching
 * Tique's `ZonedCalendar.dayKey`: a bare `YYYY-MM-DD` string is already a day
 * key and is returned unchanged, an unreadable value answers `''`.
 */
export function dayKeyOf(
  value: Date | string | null | undefined,
  timezone?: string | null,
): string {
  if (value === null || value === undefined) {
    return '';
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (DAY_KEY_PATTERN.test(trimmed)) {
      return trimmed;
    }
  }

  const instant = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(instant.getTime())) {
    return '';
  }

  return zonedDateKey(instant, resolvePlanTimeZone(timezone));
}

/**
 * One recurrence step on a `YYYY-MM-DD` day key through Guilliman's shared
 * `advanceDueDate`, so the rule (including month-end overflow and the CUSTOM
 * 30-day fallback) has a single source.
 */
export function advanceDayKey(
  dayKey: string,
  frequency?: RecurrenceFrequency | null,
  customIntervalDays?: number | null,
): string {
  if (!DAY_KEY_PATTERN.test(dayKey)) {
    return '';
  }

  const [year, month, day] = dayKey.split('-').map(Number);
  const next = advanceDueDate(
    frequency ?? 'MONTHLY',
    customIntervalDays,
    new Date(Date.UTC(year, month - 1, day)),
  );

  return `${pad(next.getUTCFullYear(), 4)}-${pad(next.getUTCMonth() + 1)}-${pad(next.getUTCDate())}`;
}

/**
 * The `YYYY-MM-DD` days of the recurring row inside the selected zone month,
 * ascending. Inactive rows, bad due dates and rows that never land in the
 * month answer `[]`; expansion stops after 400 steps, like Tique.
 */
export function expandRecurrenceInMonth(
  source: RecurrenceSource,
  year: number,
  month: number,
  timezone?: string | null,
): string[] {
  if (!source.isActive) {
    return [];
  }

  const startKey = dayKeyOf(source.nextDueDate, timezone);
  if (!DAY_KEY_PATTERN.test(startKey)) {
    return [];
  }

  const targetMonth = `${pad(year, 4)}-${pad(month)}`;
  const days: string[] = [];
  let current = startKey;

  for (let step = 0; step < MAX_STEPS; step += 1) {
    const currentMonth = current.slice(0, 7);

    if (currentMonth > targetMonth) {
      break;
    }
    if (currentMonth === targetMonth) {
      days.push(current);
    }

    const next = advanceDayKey(
      current,
      source.frequency,
      source.customIntervalDays,
    );
    if (!next) {
      break;
    }
    current = next;
  }

  return days;
}
