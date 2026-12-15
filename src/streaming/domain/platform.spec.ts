import { describe, expect, it } from 'vitest';

import { PLATFORMS, isPlatform } from './platform';

describe('Platform provider type (S1, S7)', () => {
  it('declares Twitch first, with YouTube and Kick already additive', () => {
    expect(PLATFORMS).toEqual(['twitch', 'youtube', 'kick']);
  });

  it.each(PLATFORMS)('accepts %s', (platform) => {
    expect(isPlatform(platform)).toBe(true);
  });

  it.each([
    ['Twitch'],
    ['TWITCH'],
    ['twitch '],
    [''],
    ['twith'],
    ['youtube-live'],
    [null],
    [undefined],
    [1],
    [{}],
    [['twitch']],
  ])('rejects %s', (value) => {
    expect(isPlatform(value)).toBe(false);
  });
});
