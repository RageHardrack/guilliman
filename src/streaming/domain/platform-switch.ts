import { Platform, PLATFORMS } from './platform';

/**
 * The per-platform switch of Operations → Environment variables ("Flags |
 * `STREAM_TWITCH_ENABLED`, `STREAM_YOUTUBE_ENABLED`, `STREAM_KICK_ENABLED`").
 *
 * Every platform declares its name here, so a later phase adds nothing but its
 * own adapter: the reader below already answers for it.
 */
export const PLATFORM_ENABLED_ENV: Readonly<Record<Platform, string>> =
  Object.fromEntries(
    PLATFORMS.map((platform) => [
      platform,
      `STREAM_${platform.toUpperCase()}_ENABLED`,
    ]),
  ) as Record<Platform, string>;

/** The flag exists to switch a platform off, so an absent variable means on. */
export const PLATFORM_ENABLED_DEFAULT = true;

const DISABLED_VALUES = new Set(['false', '0', 'no', 'off']);

/**
 * `undefined`, an empty value or anything that is not an explicit off keeps the
 * platform enabled; `false`/`0`/`no`/`off` (any case, trimmed) disables it and
 * Guilliman makes no outbound call to that platform.
 */
export function isPlatformEnabledFlag(raw: string | null | undefined): boolean {
  if (raw === null || raw === undefined) {
    return PLATFORM_ENABLED_DEFAULT;
  }

  return !DISABLED_VALUES.has(raw.trim().toLowerCase());
}
