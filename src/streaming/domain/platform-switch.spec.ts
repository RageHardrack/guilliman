import { PLATFORMS } from './platform';
import { PLATFORM_ENABLED_ENV, isPlatformEnabledFlag } from './platform-switch';

/** Operations → Environment variables: "Flags | `STREAM_TWITCH_ENABLED`, …". */
describe('PLATFORM_ENABLED_ENV', () => {
  it('names one flag per platform, STREAM_<PLATFORM>_ENABLED', () => {
    expect(PLATFORMS.map((platform) => PLATFORM_ENABLED_ENV[platform])).toEqual(
      [
        'STREAM_TWITCH_ENABLED',
        'STREAM_YOUTUBE_ENABLED',
        'STREAM_KICK_ENABLED',
      ],
    );
  });
});

describe('isPlatformEnabledFlag', () => {
  it('defaults to enabled when the variable is absent', () => {
    expect(isPlatformEnabledFlag(undefined)).toBe(true);
    expect(isPlatformEnabledFlag(null)).toBe(true);
  });

  it.each(['true', 'TRUE', '1', 'yes', 'on', '', 'whatever'])(
    'stays enabled for %s',
    (raw) => {
      expect(isPlatformEnabledFlag(raw)).toBe(true);
    },
  );

  it.each(['false', 'FALSE', '  false  ', '0', 'no', 'off', 'Off'])(
    'is disabled for %s',
    (raw) => {
      expect(isPlatformEnabledFlag(raw)).toBe(false);
    },
  );
});
