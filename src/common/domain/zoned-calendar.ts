/**
 * Pure, timezone-explicit calendar rules (S1, S2).
 *
 * Every finance surface follows the IANA zone of the user who reads it, while
 * the SUNAT/tax surfaces keep a fixed Lima calendar; the process stays in UTC
 * and no server-wide `TZ` is ever set. These helpers therefore take the zone as
 * an argument instead of reading `Date`'s local getters, and they build every
 * read range from the same zone they bucket rows with, so a row can never fall
 * outside the range that selected it (L5.4).
 *
 * Only `Intl` is used: Guilliman ships no date library, and the `cron` job in
 * `exchange-rates-cron.service.ts` already takes an IANA id the same way.
 */
import {
  resolveMonthWindow,
  type MonthWindowResult,
} from './month-window';

/** S2: SUNAT due dates are legal Peruvian dates, whoever declares them. */
export const LIMA_TIME_ZONE = 'America/Lima';

/** L5.2: a user without a stored zone keeps today's UTC behaviour. */
const FALLBACK_TIME_ZONE = 'UTC';

/** A `YYYY-MM` fiscal month key, `YYYY-MM` with a real month. */
const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;

const DAY_MS = 24 * 60 * 60 * 1000;

/** A calendar month of one zone: `[start, endExclusive)` as UTC instants. */
export interface ZonedMonthRange {
  /** First instant of the month in the zone. */
  start: Date;
  /** First instant of the next month in the zone: use `lt`, never `lte`. */
  endExclusive: Date;
}

/** The wall clock of an instant in a zone, read as if it were UTC. */
interface ZonedWallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** One formatter per zone: building it is the expensive part of `Intl`. */
const formatters = new Map<string, Intl.DateTimeFormat>();

/**
 * An `Intl` formatter that renders a zone's wall clock with numeric fields.
 * `h23` is used instead of `hour12: false` because the latter renders midnight
 * as hour `24` in some ICU builds.
 */
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached) {
    return cached;
  }

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  formatters.set(timeZone, formatter);
  return formatter;
}

/** The zone-local wall clock of an instant. */
function wallClockOf(instant: Date, timeZone: string): ZonedWallClock {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const field = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value);

  return {
    year: field('year'),
    month: field('month'),
    day: field('day'),
    hour: field('hour'),
    minute: field('minute'),
    second: field('second'),
  };
}

/** The wall clock of an instant in a zone, in milliseconds since the epoch. */
function wallMsOf(instant: Date, timeZone: string): number {
  const { year, month, day, hour, minute, second } = wallClockOf(
    instant,
    timeZone,
  );
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

/**
 * The zone offset in effect at an instant, in milliseconds: wall clock minus
 * the instant itself. `Intl` reads whole seconds only, so the instant is
 * truncated to the second before subtracting.
 */
function offsetMsAt(instant: Date, timeZone: string): number {
  const wholeSecond = Math.floor(instant.getTime() / 1000) * 1000;
  return wallMsOf(instant, timeZone) - wholeSecond;
}

/**
 * The first instant of a zone-local day, or the first instant after it when the
 * zone skips that midnight (a DST jump at 00:00, which Lima and Caracas never
 * have).
 *
 * The wall clock is not enough on its own: an offset applied to a wall-clock
 * value can land in the other side of a DST transition. So every offset in
 * effect around that day is tried, and the one whose instant really renders
 * that wall clock wins.
 */
function startOfZonedDay(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  // `month` may overflow on purpose (13 means January of the next year).
  const wallMs = Date.UTC(year, month - 1, day);

  const offsets = new Set<number>();
  for (const probe of [-2, -1, 0, 1, 2]) {
    offsets.add(offsetMsAt(new Date(wallMs + probe * DAY_MS), timeZone));
  }

  const candidates = [...offsets]
    .map((offset) => wallMs - offset)
    .sort((left, right) => left - right);

  const exact = candidates.find(
    (candidate) => wallMsOf(new Date(candidate), timeZone) === wallMs,
  );
  if (exact !== undefined) {
    return new Date(exact);
  }

  // The wall clock does not exist in this zone: the day starts at the single
  // instant where the clock jumped over it.
  const afterGap = candidates.find(
    (candidate) => wallMsOf(new Date(candidate), timeZone) > wallMs,
  );
  return new Date(afterGap ?? candidates[candidates.length - 1]);
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}

/**
 * The `YYYY-MM-DD` day of an instant as the zone reads it. Independent of the
 * process `TZ`: 2026-11-01T04:30Z is October 31st in Lima and November 1st in
 * Caracas and UTC.
 */
export function zonedDateKey(instant: Date, timeZone: string): string {
  const { year, month, day } = wallClockOf(instant, timeZone);
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** The `YYYY-MM` month key of an instant as the zone reads it. */
export function zonedMonthKey(instant: Date, timeZone: string): string {
  return zonedDateKey(instant, timeZone).slice(0, 7);
}

/**
 * The read range of a `YYYY-MM` month in a zone: its first instant and the
 * first instant of the next month, both as UTC instants. Both edges are the
 * zone's local midnights, so the range stays exact across a DST transition.
 *
 * A malformed key throws instead of returning an `Invalid Date`, because the
 * callers use the range directly in a database filter.
 */
export function zonedMonthRange(
  monthKey: string,
  timeZone: string,
): ZonedMonthRange {
  if (!MONTH_KEY.test(monthKey)) {
    throw new RangeError(
      `Periodo inválido "${monthKey}": usa el formato YYYY-MM.`,
    );
  }

  const [year, month] = monthKey.split('-').map(Number);
  return {
    start: startOfZonedDay(year, month, 1, timeZone),
    endExclusive: startOfZonedDay(year, month + 1, 1, timeZone),
  };
}

/**
 * A `YYYY-MM` key reduced to an instant whose UTC month key is that month, so
 * the UTC month arithmetic of `resolveMonthWindow` can default a window to the
 * current month of a zone. The middle of the month is used because every zone
 * offset (-12h..+14h) keeps a mid-month instant inside its own month on both
 * calendars.
 */
function anchorOf(monthKey: string): Date {
  const [year, month] = monthKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 15, 12));
}

/**
 * Resolve a requested window with the contract and validation of
 * `resolveMonthWindow`, but in the zone the caller reads: with no
 * `to_month` the window ends in the month `now` falls in *there*, with no
 * `from_month` it is the same six months long, and a malformed key or an
 * inverted window is refused with the same message. The returned range is built
 * from `zonedMonthRange`, so the buckets of `zonedMonthKey` and the range agree
 * (L5.4).
 */
export function zonedMonthWindow(
  input: { fromMonth?: string; toMonth?: string },
  now: Date,
  timeZone: string,
): MonthWindowResult {
  // Anchored on the zone's current month, so the default `to_month` is the
  // month the user is living in and not the UTC one.
  const resolved = resolveMonthWindow(
    input,
    anchorOf(zonedMonthKey(now, timeZone)),
  );

  if ('error' in resolved) {
    return resolved;
  }

  const { fromMonth, toMonth, months } = resolved.window;
  return {
    window: {
      fromMonth,
      toMonth,
      months,
      start: zonedMonthRange(fromMonth, timeZone).start,
      endExclusive: zonedMonthRange(toMonth, timeZone).endExclusive,
    },
  };
}

/**
 * L5.2: the zone a request reads with. A user who has not stored one yet keeps
 * today's production behaviour (UTC) until Tique fills it in at login.
 */
export function resolveUserTimeZone(stored: string | null): string {
  return stored === null ? FALLBACK_TIME_ZONE : stored;
}
