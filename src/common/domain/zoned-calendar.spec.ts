import { describe, expect, it } from 'vitest';

import {
  LIMA_TIME_ZONE,
  resolveUserTimeZone,
  zonedDateKey,
  zonedMonthKey,
  zonedMonthRange,
  zonedMonthWindow,
} from './zoned-calendar';

/** The same instant reads as October in Lima and November in Caracas and UTC. */
const BOUNDARY = new Date('2026-11-01T04:30:00.000Z');

/** Zones the suite pins: no DST (Lima, Caracas, UTC), DST north and east. */
const ZONES = [
  LIMA_TIME_ZONE,
  'America/Caracas',
  'UTC',
  'America/New_York',
  'Europe/Madrid',
  'Asia/Tokyo',
];

const MONTH_KEYS = [
  '2026-01',
  '2026-03',
  '2026-10',
  '2026-11',
  '2026-12',
  '2027-02',
];

/** Key arithmetic on the key itself, so the expectation is TZ-independent. */
function nextMonthKey(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number);
  const next = new Date(Date.UTC(year, month, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The key before `monthKey`, for the boundary assertion below. */
function previousKey(monthKey: string): string {
  const [year, month] = monthKey.split('-').map(Number);
  const previous = new Date(Date.UTC(year, month - 2, 1));
  return `${previous.getUTCFullYear()}-${String(previous.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * S1/S2: the calendar of a user's own IANA zone, independent of the process
 * `TZ`. Every expectation is an absolute UTC instant or a zone-local key, so
 * the same suite has to pass under `TZ=UTC`, `TZ=America/Lima` and
 * `TZ=Asia/Tokyo`.
 */
describe('zonedDateKey / zonedMonthKey (S1)', () => {
  it('reads one instant as October in Lima and November in Caracas and UTC', () => {
    expect(zonedDateKey(BOUNDARY, LIMA_TIME_ZONE)).toBe('2026-10-31');
    expect(zonedDateKey(BOUNDARY, 'America/Caracas')).toBe('2026-11-01');
    expect(zonedDateKey(BOUNDARY, 'UTC')).toBe('2026-11-01');

    expect(zonedMonthKey(BOUNDARY, LIMA_TIME_ZONE)).toBe('2026-10');
    expect(zonedMonthKey(BOUNDARY, 'America/Caracas')).toBe('2026-11');
    expect(zonedMonthKey(BOUNDARY, 'UTC')).toBe('2026-11');
  });

  it('moves the day key exactly at the zone midnight, not at the UTC one', () => {
    // Lima is UTC-5: 05:00Z is local midnight.
    expect(
      zonedDateKey(new Date('2026-11-01T04:59:59.999Z'), LIMA_TIME_ZONE),
    ).toBe('2026-10-31');
    expect(
      zonedDateKey(new Date('2026-11-01T05:00:00.000Z'), LIMA_TIME_ZONE),
    ).toBe('2026-11-01');

    // Caracas is UTC-4.
    expect(
      zonedDateKey(new Date('2026-11-01T03:59:59.999Z'), 'America/Caracas'),
    ).toBe('2026-10-31');
    expect(
      zonedDateKey(new Date('2026-11-01T04:00:00.000Z'), 'America/Caracas'),
    ).toBe('2026-11-01');
  });

  it('reads a zone east of UTC as the next day', () => {
    expect(
      zonedDateKey(new Date('2026-10-31T14:30:00.000Z'), 'Asia/Tokyo'),
    ).toBe('2026-10-31');
    expect(
      zonedDateKey(new Date('2026-10-31T15:00:00.000Z'), 'Asia/Tokyo'),
    ).toBe('2026-11-01');
    expect(
      zonedMonthKey(new Date('2026-10-31T15:00:00.000Z'), 'Asia/Tokyo'),
    ).toBe('2026-11');
  });
});

describe('zonedMonthRange (S1, S2)', () => {
  it('starts and ends a Lima month at its local midnight', () => {
    const range = zonedMonthRange('2026-11', LIMA_TIME_ZONE);

    expect(range.start.toISOString()).toBe('2026-11-01T05:00:00.000Z');
    expect(range.endExclusive.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(zonedDateKey(range.start, LIMA_TIME_ZONE)).toBe('2026-11-01');
    expect(
      zonedDateKey(new Date(range.start.getTime() - 1), LIMA_TIME_ZONE),
    ).toBe('2026-10-31');
    expect(
      zonedDateKey(new Date(range.endExclusive.getTime() - 1), LIMA_TIME_ZONE),
    ).toBe('2026-11-30');
  });

  it('starts and ends a Caracas month at its local midnight', () => {
    const range = zonedMonthRange('2026-11', 'America/Caracas');

    expect(range.start.toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(range.endExclusive.toISOString()).toBe('2026-12-01T04:00:00.000Z');
  });

  it('starts and ends a UTC month at midnight UTC', () => {
    const range = zonedMonthRange('2026-11', 'UTC');

    expect(range.start.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(range.endExclusive.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  it('ends a New York month one hour earlier after the fall-back transition', () => {
    // DST ends on 2026-11-01 at 02:00 local: November starts in EDT (-4) and
    // December starts in EST (-5).
    const range = zonedMonthRange('2026-11', 'America/New_York');

    expect(range.start.toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(range.endExclusive.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(zonedDateKey(range.start, 'America/New_York')).toBe('2026-11-01');
    expect(
      zonedDateKey(
        new Date(range.endExclusive.getTime() - 1),
        'America/New_York',
      ),
    ).toBe('2026-11-30');
  });

  it('spans the Madrid spring-forward month with both local midnights', () => {
    // DST starts on 2026-03-29 at 02:00 local: March starts in CET (+1) and
    // April starts in CEST (+2).
    const range = zonedMonthRange('2026-03', 'Europe/Madrid');

    expect(range.start.toISOString()).toBe('2026-02-28T23:00:00.000Z');
    expect(range.endExclusive.toISOString()).toBe('2026-03-31T22:00:00.000Z');
    expect(zonedDateKey(range.start, 'Europe/Madrid')).toBe('2026-03-01');
    expect(
      zonedDateKey(new Date(range.endExclusive.getTime() - 1), 'Europe/Madrid'),
    ).toBe('2026-03-31');
  });

  it('rolls December over to January of the next year', () => {
    const range = zonedMonthRange('2026-12', LIMA_TIME_ZONE);

    expect(range.start.toISOString()).toBe('2026-12-01T05:00:00.000Z');
    expect(range.endExclusive.toISOString()).toBe('2027-01-01T05:00:00.000Z');
    expect(zonedMonthKey(range.endExclusive, LIMA_TIME_ZONE)).toBe('2027-01');
    expect(zonedDateKey(range.endExclusive, LIMA_TIME_ZONE)).toBe('2027-01-01');
  });

  it('refuses a malformed month key instead of returning an invalid date', () => {
    expect(() => zonedMonthRange('2026-13', LIMA_TIME_ZONE)).toThrow(
      RangeError,
    );
    expect(() => zonedMonthRange('2026-13', LIMA_TIME_ZONE)).toThrow(
      'Periodo inválido "2026-13": usa el formato YYYY-MM.',
    );
    expect(() => zonedMonthRange('2026-11-01', LIMA_TIME_ZONE)).toThrow(
      RangeError,
    );
    expect(() => zonedMonthRange('', LIMA_TIME_ZONE)).toThrow(RangeError);
  });

  it('keeps every instant of a month inside the range that selected it', () => {
    for (const timeZone of ZONES) {
      for (const monthKey of MONTH_KEYS) {
        const { start, endExclusive } = zonedMonthRange(monthKey, timeZone);
        const lastInside = new Date(endExclusive.getTime() - 1);
        const middle = new Date((start.getTime() + endExclusive.getTime()) / 2);
        const next = nextMonthKey(monthKey);

        // The range starts exactly at the zone-local first instant of the month.
        expect(zonedMonthKey(start, timeZone)).toBe(monthKey);
        expect(zonedDateKey(start, timeZone)).toBe(`${monthKey}-01`);
        expect(zonedMonthKey(new Date(start.getTime() + 1), timeZone)).toBe(
          monthKey,
        );
        expect(zonedMonthKey(new Date(start.getTime() - 1), timeZone)).toBe(
          previousKey(monthKey),
        );
        expect(zonedMonthKey(middle, timeZone)).toBe(monthKey);
        expect(zonedMonthKey(lastInside, timeZone)).toBe(monthKey);
        expect(endExclusive.getTime()).toBeGreaterThan(lastInside.getTime());
        // `endExclusive` is the first instant of the next month, never a row.
        expect(zonedMonthKey(endExclusive, timeZone)).toBe(next);
        expect(zonedDateKey(endExclusive, timeZone)).toBe(`${next}-01`);
      }
    }
  });
});

describe('zonedMonthWindow (S1, L5.4)', () => {
  it('defaults to the last six months ending with the current month of the zone', () => {
    const resolved = zonedMonthWindow({}, BOUNDARY, LIMA_TIME_ZONE);

    expect(resolved).toEqual({
      window: {
        fromMonth: '2026-05',
        toMonth: '2026-10',
        months: [
          '2026-05',
          '2026-06',
          '2026-07',
          '2026-08',
          '2026-09',
          '2026-10',
        ],
        start: new Date('2026-05-01T05:00:00.000Z'),
        endExclusive: new Date('2026-11-01T05:00:00.000Z'),
      },
    });
  });

  it('reads the current month in the user zone, not in UTC', () => {
    const lima = zonedMonthWindow({}, BOUNDARY, LIMA_TIME_ZONE);
    const utc = zonedMonthWindow({}, BOUNDARY, 'UTC');
    const caracas = zonedMonthWindow({}, BOUNDARY, 'America/Caracas');

    expect('window' in lima && lima.window.toMonth).toBe('2026-10');
    expect('window' in utc && utc.window.toMonth).toBe('2026-11');
    expect('window' in utc && utc.window.fromMonth).toBe('2026-06');
    expect('window' in caracas && caracas.window.toMonth).toBe('2026-11');
  });

  it('builds the requested range from the zone month range', () => {
    const resolved = zonedMonthWindow(
      { fromMonth: '2026-03', toMonth: '2026-04' },
      BOUNDARY,
      'America/New_York',
    );

    expect(resolved).toEqual({
      window: {
        fromMonth: '2026-03',
        toMonth: '2026-04',
        months: ['2026-03', '2026-04'],
        // March 1 is EST (-5) and May 1 is EDT (-4).
        start: new Date('2026-03-01T05:00:00.000Z'),
        endExclusive: new Date('2026-05-01T04:00:00.000Z'),
      },
    });
  });

  it('defaults only the missing edge of the window', () => {
    const fromOnly = zonedMonthWindow(
      { fromMonth: '2026-08' },
      BOUNDARY,
      LIMA_TIME_ZONE,
    );
    const toOnly = zonedMonthWindow(
      { toMonth: '2026-03' },
      BOUNDARY,
      LIMA_TIME_ZONE,
    );

    expect('window' in fromOnly && fromOnly.window.toMonth).toBe('2026-10');
    expect('window' in fromOnly && fromOnly.window.months).toHaveLength(3);
    expect('window' in toOnly && toOnly.window.fromMonth).toBe('2025-10');
    expect('window' in toOnly && toOnly.window.months).toHaveLength(6);
  });

  it('agrees with zonedMonthKey about the month of every edge', () => {
    for (const timeZone of ZONES) {
      const resolved = zonedMonthWindow(
        { fromMonth: '2026-10', toMonth: '2026-12' },
        BOUNDARY,
        timeZone,
      );

      expect('window' in resolved).toBe(true);
      if (!('window' in resolved)) {
        return;
      }

      const { window } = resolved;
      expect(zonedMonthKey(window.start, timeZone)).toBe('2026-10');
      expect(
        zonedMonthKey(new Date(window.endExclusive.getTime() - 1), timeZone),
      ).toBe('2026-12');
      // Every month of the range is keyed by its own local range.
      for (const month of window.months) {
        const range = zonedMonthRange(month, timeZone);
        expect(zonedMonthKey(range.start, timeZone)).toBe(month);
        expect(zonedMonthKey(range.endExclusive, timeZone)).toBe(
          nextMonthKey(month),
        );
      }
    }
  });

  it('refuses a malformed month instead of reading anything', () => {
    expect(
      zonedMonthWindow({ fromMonth: '2026-13' }, BOUNDARY, LIMA_TIME_ZONE),
    ).toEqual({ error: 'Periodo inválido "2026-13": usa el formato YYYY-MM.' });
    expect(
      zonedMonthWindow({ toMonth: 'noviembre' }, BOUNDARY, LIMA_TIME_ZONE),
    ).toEqual({
      error: 'Periodo inválido "noviembre": usa el formato YYYY-MM.',
    });
  });

  it('refuses an inverted window', () => {
    expect(
      zonedMonthWindow(
        { fromMonth: '2026-12', toMonth: '2026-11' },
        BOUNDARY,
        LIMA_TIME_ZONE,
      ),
    ).toEqual({
      error:
        'Ventana inválida: from_month "2026-12" es posterior a to_month "2026-11".',
    });
  });
});

describe('resolveUserTimeZone (L5.2, S2)', () => {
  it('pins the SUNAT calendar to Lima', () => {
    expect(LIMA_TIME_ZONE).toBe('America/Lima');
  });

  it('returns a stored IANA id unchanged', () => {
    expect(resolveUserTimeZone('America/Caracas')).toBe('America/Caracas');
    expect(resolveUserTimeZone('Europe/Madrid')).toBe('Europe/Madrid');
    expect(resolveUserTimeZone('UTC')).toBe('UTC');
  });

  it('falls back to UTC while the user has no zone stored', () => {
    expect(resolveUserTimeZone(null)).toBe('UTC');
  });
});
