import { describe, expect, it } from 'vitest';

import { dedupeKey, isValidEventId } from './dedupe';
import { StreamingDomainError } from './streaming-domain-error';

describe('event dedupe key (platform, eventId)', () => {
  it('pairs the platform with the platform-native event id', () => {
    expect(dedupeKey('twitch', 'abc-123')).toBe('twitch:abc-123');
  });

  it('keeps the same event id on two platforms apart', () => {
    expect(dedupeKey('twitch', '1')).not.toBe(dedupeKey('kick', '1'));
  });

  it.each([[''], ['   '], [42], [null], [undefined]])(
    'refuses the eventId %s',
    (eventId) => {
      expect(() => dedupeKey('twitch', eventId as string)).toThrow(
        StreamingDomainError,
      );
    },
  );

  it.each([
    ['abc-123', true],
    ['1', true],
    ['', false],
    ['  ', false],
    [42, false],
    [null, false],
    [undefined, false],
  ])('classifies the eventId %s as usable: %s', (eventId, expected) => {
    expect(isValidEventId(eventId)).toBe(expected);
  });
});
