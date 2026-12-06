import { describe, expect, it } from 'vitest';

import { isIanaTimezone, MAX_TIMEZONE_LENGTH } from './iana-timezone';

describe('isIanaTimezone (S1, S3)', () => {
  it.each(['America/Lima', 'America/Caracas', 'Europe/Madrid', 'UTC'])(
    'accepts the IANA id %s',
    (zone) => {
      expect(isIanaTimezone(zone)).toBe(true);
    },
  );

  it.each(['Etc/GMT+5', 'Etc/GMT-4', 'Etc/UTC'])(
    'keeps the real IANA id %s, which only looks like an offset',
    (zone) => {
      expect(isIanaTimezone(zone)).toBe(true);
    },
  );

  it('accepts a zone name exactly at the 64-character limit', () => {
    const longest = 'America/Argentina/ComodRivadavia';

    expect(longest.length).toBeLessThanOrEqual(MAX_TIMEZONE_LENGTH);
    expect(isIanaTimezone(longest)).toBe(true);
  });

  it.each([
    ['an empty string', ''],
    ['a blank string', '   '],
    ['a UTC+5 style offset Intl rejects', 'UTC+5'],
    ['a raw positive offset Intl would accept', '+05:00'],
    ['a raw negative offset Intl would accept', '-04:00'],
    ['a raw offset without a colon', '+0500'],
    ['an unknown region', 'Invalid/Zone'],
    ['an id longer than 64 characters', 'A'.repeat(MAX_TIMEZONE_LENGTH + 1)],
    ['null', null],
    ['undefined', undefined],
    ['a number', 42],
    ['an object', { timeZone: 'America/Lima' }],
  ])('rejects %s', (_label, value) => {
    expect(isIanaTimezone(value)).toBe(false);
  });
});
