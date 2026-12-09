import { Platform, isPlatform } from './platform';
import { StreamingDomainError } from './streaming-domain-error';

/** 15 minutes: duplicates arrive within seconds or on a reconnect, never later. */
export const STREAM_DEDUPE_TTL_SECONDS = 900;

/** Hard cap of the in-process dedupe map. */
export const STREAM_DEDUPE_MAX_ENTRIES = 5000;

export function isValidEventId(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * The dedupe identity of one event (D4): `(platform, eventId)`, with `eventId`
 * the platform's own id (Twitch `message_id`, YouTube `item.id`, Kick
 * `message_id`). Two platforms can reuse an id, so the platform is part of it.
 */
export function dedupeKey(platform: Platform, eventId: string): string {
  if (!isPlatform(platform)) {
    throw new StreamingDomainError('Stream event platform is unknown');
  }
  if (!isValidEventId(eventId)) {
    throw new StreamingDomainError('Stream event id is required');
  }

  return `${platform}:${eventId}`;
}
