import { Platform, isPlatform } from './platform';
import { StreamingDomainError } from './streaming-domain-error';

/** Where the platform-facing webhook routes live (same prefix as GitHub's). */
export const STREAM_WEBHOOK_PATH_PREFIX = '/api/v1/webhooks';

/** Only inbound transports have a webhook route; YouTube is a stream source. */
const WEBHOOK_PLATFORMS: readonly Platform[] = ['twitch', 'kick'];

export function webhookPathFor(platform: Platform): string | null {
  return WEBHOOK_PLATFORMS.includes(platform)
    ? `${STREAM_WEBHOOK_PATH_PREFIX}/${platform}`
    : null;
}

/**
 * The callback URL is derived, never configured per platform:
 * `STREAM_PUBLIC_BASE_URL` plus the fixed webhook path (S7/D11). That keeps the
 * platform-side registration stable while the client id/secret move into the
 * database, and it is why adding a provider type needs no new env name.
 *
 * An unusable base URL answers null instead of a broken URL: the list endpoint
 * shows no callback rather than crashing on a typo (R10).
 */
export function deriveWebhookCallbackUrl(
  publicBaseUrl: string,
  platform: Platform,
): string | null {
  if (!isPlatform(platform)) {
    throw new StreamingDomainError('Stream platform is unknown');
  }
  const path = webhookPathFor(platform);
  if (path === null || typeof publicBaseUrl !== 'string') {
    return null;
  }
  const base = publicBaseUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/i.test(base)) {
    return null;
  }

  return `${base}${path}`;
}
