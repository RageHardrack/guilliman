/**
 * The provider type enum of the stream hub (S1, S7/D11). This union **is** the
 * enum: it is the value stored in `stream_providers.platform`, the key every
 * adapter registry uses, and the only place a new provider type is declared.
 *
 * Adding a platform in a later phase is additive: one literal here plus one
 * `case` in the guard, one `StreamSource` adapter, and a runtime provider row.
 * Phase order is Twitch first, then YouTube, then Kick.
 */
export type Platform = 'twitch' | 'youtube' | 'kick';

/** Phase order, Twitch first (S1: only Twitch now, the rest already declared). */
export const PLATFORMS: readonly Platform[] = ['twitch', 'youtube', 'kick'];

/**
 * Guards an HTTP `:platform` parameter or a webhook payload before it reaches a
 * repository; the repo registers no `ValidationPipe`.
 */
export function isPlatform(value: unknown): value is Platform {
  return value === 'twitch' || value === 'youtube' || value === 'kick';
}
