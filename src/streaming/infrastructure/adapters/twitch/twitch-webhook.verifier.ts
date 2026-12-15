import { ConfigService } from '@nestjs/config';

import { createHmac, timingSafeEqual } from 'node:crypto';

import { Platform } from '../../../domain/platform';
import { RawWebhook } from '../../../application/ports/stream-source.port';
import { StreamingDomainError } from '../../../domain/streaming-domain-error';
import { StreamSecretCipher } from '../../../application/ports/stream-secret-cipher.port';
import { StreamSecretUnavailableError } from '../../../application/ports/stream-secret-cipher.port';
import { StreamProviderRepository } from '../../../application/ports/stream-provider.repository.port';

export const TWITCH_MESSAGE_ID_HEADER = 'twitch-eventsub-message-id';
export const TWITCH_TIMESTAMP_HEADER = 'twitch-eventsub-message-timestamp';
export const TWITCH_SIGNATURE_HEADER = 'twitch-eventsub-message-signature';
export const TWITCH_MESSAGE_TYPE_HEADER = 'twitch-eventsub-message-type';

/** Reject a signed body whose timestamp is older (or newer) than this. */
export const STREAM_WEBHOOK_MAX_SKEW_SECONDS = 600;

const SHA256_PREFIX = 'sha256=';
const HEX_DIGEST = /^[0-9a-f]{64}$/i;

export type TwitchWebhookFailureReason =
  | 'missing_headers'
  | 'malformed_timestamp'
  | 'provider_unavailable'
  | 'secret_unavailable'
  | 'malformed_signature'
  | 'stale_timestamp'
  | 'signature_mismatch'
  | 'malformed_payload';

/**
 * The verified envelope: exactly what the platform signed, plus the headers that
 * identify it. Nothing here is published yet; the ingest use case decides that.
 */
export type TwitchWebhookVerification =
  | {
      readonly ok: true;
      readonly platform: Platform;
      readonly messageId: string;
      readonly messageType: string;
      readonly timestamp: string;
      readonly payload: unknown;
    }
  | { readonly ok: false; readonly reason: TwitchWebhookFailureReason };

export interface TwitchWebhookVerifierOptions {
  readonly providers: StreamProviderRepository;
  readonly cipher: StreamSecretCipher;
  readonly config: ConfigService;
  readonly now?: () => number;
  readonly logger?: { warn(message: string): void };
}

/**
 * The documented Twitch construction: HMAC-SHA256 over
 * `messageId + timestamp + rawBody`, rendered as lowercase hex.
 */
export function twitchEventSubSignature(
  secret: string,
  messageId: string,
  timestamp: string,
  rawBody: string,
): string {
  return createHmac('sha256', secret)
    .update(messageId + timestamp + rawBody)
    .digest('hex');
}

function headerOf(
  headers: Record<string, string | undefined>,
  name: string,
): string | undefined {
  const direct = headers[name];
  if (typeof direct === 'string' && direct !== '') {
    return direct;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (
      key.toLowerCase() === name &&
      typeof value === 'string' &&
      value !== ''
    ) {
      return value;
    }
  }

  return undefined;
}

/**
 * Verifies a Twitch EventSub delivery before any parsing (AC 1.7): the
 * provider row must exist and be enabled, its webhook secret must decrypt, the
 * timestamp must be inside the skew window, and the HMAC must match the exact
 * bytes received. Every failure answers a reason and publishes nothing — there
 * is no "allow unsigned" mode on this route.
 */
export class TwitchWebhookVerifier {
  private readonly providers: StreamProviderRepository;
  private readonly cipher: StreamSecretCipher;
  private readonly config: ConfigService;
  private readonly now: () => number;
  private readonly logger: { warn(message: string): void };

  constructor(options: TwitchWebhookVerifierOptions) {
    this.providers = options.providers;
    this.cipher = options.cipher;
    this.config = options.config;
    this.now = options.now ?? (() => Date.now());
    this.logger = options.logger ?? { warn: () => undefined };
  }

  async verify(input: RawWebhook): Promise<TwitchWebhookVerification> {
    const messageId = headerOf(input.headers, TWITCH_MESSAGE_ID_HEADER);
    const timestamp = headerOf(input.headers, TWITCH_TIMESTAMP_HEADER);
    const signature = headerOf(input.headers, TWITCH_SIGNATURE_HEADER);
    const messageType = headerOf(input.headers, TWITCH_MESSAGE_TYPE_HEADER);
    if (
      messageId === undefined ||
      timestamp === undefined ||
      signature === undefined ||
      messageType === undefined
    ) {
      return this.fail('missing_headers');
    }

    const sentAt = Date.parse(timestamp);
    if (Number.isNaN(sentAt)) {
      return this.fail('malformed_timestamp');
    }

    const provider = await this.providers.findByPlatform('twitch');
    if (provider === null || !provider.enabled) {
      return this.fail('provider_unavailable');
    }
    if (provider.webhookSecretCipher === null) {
      return this.fail('secret_unavailable');
    }
    let secret: string;
    try {
      secret = this.cipher.decrypt(provider.webhookSecretCipher, {
        platform: 'twitch',
        purpose: 'webhook_secret',
      });
    } catch (error) {
      if (
        error instanceof StreamSecretUnavailableError ||
        error instanceof StreamingDomainError
      ) {
        return this.fail('secret_unavailable');
      }
      throw error;
    }

    if (!signature.startsWith(SHA256_PREFIX)) {
      return this.fail('malformed_signature');
    }
    const providedDigest = signature.slice(SHA256_PREFIX.length);
    if (!HEX_DIGEST.test(providedDigest)) {
      return this.fail('malformed_signature');
    }

    const maxSkewSeconds = Number.parseInt(
      this.config.get<string>('STREAM_WEBHOOK_MAX_SKEW_SECONDS') ??
        String(STREAM_WEBHOOK_MAX_SKEW_SECONDS),
      10,
    );
    const maxSkewMs =
      (Number.isFinite(maxSkewSeconds) && maxSkewSeconds > 0
        ? maxSkewSeconds
        : STREAM_WEBHOOK_MAX_SKEW_SECONDS) * 1000;
    if (Math.abs(this.now() - sentAt) > maxSkewMs) {
      return this.fail('stale_timestamp');
    }

    const expected = Buffer.from(
      twitchEventSubSignature(secret, messageId, timestamp, input.rawBody),
      'hex',
    );
    const provided = Buffer.from(providedDigest, 'hex');
    if (
      provided.length !== expected.length ||
      !timingSafeEqual(provided, expected)
    ) {
      return this.fail('signature_mismatch');
    }

    let payload: unknown;
    try {
      payload = JSON.parse(input.rawBody) as unknown;
    } catch {
      return this.fail('malformed_payload');
    }

    return {
      ok: true,
      platform: 'twitch',
      messageId,
      messageType,
      timestamp,
      payload,
    };
  }

  /** Reason only: never the signature, the secret or the body. */
  private fail(reason: TwitchWebhookFailureReason): TwitchWebhookVerification {
    this.logger.warn(`streaming.webhook.verification_failed (${reason})`);

    return { ok: false, reason };
  }
}
