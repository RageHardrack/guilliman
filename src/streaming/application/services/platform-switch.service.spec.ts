import { ConfigService } from '@nestjs/config';

import { describe, expect, it, vi } from 'vitest';

import { StreamPlatformSwitch } from './platform-switch.service';
import { PLATFORM_ENABLED_ENV } from '../../domain/platform-switch';

const configReading = (
  env: Record<string, string | undefined>,
): ConfigService =>
  ({
    get: vi.fn((name: string) => env[name]),
  }) as unknown as ConfigService;

describe('StreamPlatformSwitch', () => {
  it('reads the variable lazily on every call', () => {
    const env: Record<string, string | undefined> = {};
    const service = new StreamPlatformSwitch(configReading(env));

    expect(service.isEnabled('twitch')).toBe(true);
    env.STREAM_TWITCH_ENABLED = 'false';
    expect(service.isEnabled('twitch')).toBe(false);
  });

  it('reads the flag of the platform it is asked about', () => {
    const config = configReading({ STREAM_KICK_ENABLED: 'false' });
    const service = new StreamPlatformSwitch(config);

    expect(service.isEnabled('twitch')).toBe(true);
    expect(service.isEnabled('kick')).toBe(false);
    expect(config.get).toHaveBeenCalledWith(PLATFORM_ENABLED_ENV.kick);
    expect(config.get).toHaveBeenCalledWith(PLATFORM_ENABLED_ENV.twitch);
  });

  it('generalises to a platform that is not implemented yet', () => {
    const service = new StreamPlatformSwitch(
      configReading({ STREAM_YOUTUBE_ENABLED: 'false' }),
    );

    expect(service.isEnabled('youtube')).toBe(false);
    expect(service.isEnabled('twitch')).toBe(true);
  });
});
