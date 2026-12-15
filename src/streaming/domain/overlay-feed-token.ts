import { createHash, randomBytes } from 'node:crypto';

import { StreamingDomainError } from './streaming-domain-error';

/**
 * Recognizable prefix of an overlay feed token: a leaked value in a log or a
 * browser URL is identifiable as a Guilliman feed credential and never confused
 * with a session JWT or an MCP token (D6).
 */
export const OVERLAY_FEED_TOKEN_PREFIX = 'ovft_';
export const OVERLAY_FEED_TOKEN_NAME_MAX_LENGTH = 60;

/** 32 random bytes, base64url encoded without padding. */
const ENTROPY_BYTES = 32;
const ENTROPY_LENGTH = 43;

const WELL_FORMED = new RegExp(
  `^${OVERLAY_FEED_TOKEN_PREFIX}[A-Za-z0-9_-]{${ENTROPY_LENGTH}}$`,
);

/**
 * Issues a fresh high-entropy feed token. The plaintext exists only in the
 * creation response; the row keeps `hashOverlayFeedToken` of it (D6).
 */
export function generateOverlayFeedToken(): string {
  return `${OVERLAY_FEED_TOKEN_PREFIX}${randomBytes(ENTROPY_BYTES).toString('base64url')}`;
}

/** sha256 hex over the full token: the single digest used to store and look up. */
export function hashOverlayFeedToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Structural check before any database work (D6, R11). */
export function isOverlayFeedTokenWellFormed(value: unknown): value is string {
  return typeof value === 'string' && WELL_FORMED.test(value);
}

/** The token name, validated before the row is written. */
export function assertOverlayFeedTokenName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : '';
  if (name === '' || name.length > OVERLAY_FEED_TOKEN_NAME_MAX_LENGTH) {
    throw new StreamingDomainError(
      `Overlay feed token name is required and must be at most ${OVERLAY_FEED_TOKEN_NAME_MAX_LENGTH} characters`,
    );
  }

  return name;
}
