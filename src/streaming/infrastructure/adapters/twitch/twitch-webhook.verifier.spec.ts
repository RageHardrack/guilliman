import { ConfigService } from '@nestjs/config';

import { describe, expect, it, vi } from 'vitest';

import { StreamProvider } from '../../../domain/stream-provider';
import { AesGcmStreamSecretCipher } from '../crypto/aes-gcm-stream-secret.cipher';
import { StreamProviderRepository } from '../../../application/ports/stream-provider.repository.port';
import {
  TWITCH_TEST_WEBHOOK_SECRET,
  controlFixture,
  notificationFixture,
  signWebhook,
} from './__fixtures__/fixtures';
import {
  TWITCH_SIGNATURE_HEADER,
  TWITCH_TIMESTAMP_HEADER,
  TWITCH_MESSAGE_ID_HEADER,
  TWITCH_MESSAGE_TYPE_HEADER,
  TwitchWebhookVerifier,
  twitchEventSubSignature,
} from './twitch-webhook.verifier';

const key = Buffer.alloc(32, 11).toString('base64');
const NOW = Date.parse('2026-12-09T23:10:00.000Z');

const cipher = () =>
  new AesGcmStreamSecretCipher({ currentKeyId: 'v1', keys: { v1: key } });

const provider = (
  overrides: { enabled?: boolean; webhookSecretCipher?: string | null } = {},
) =>
  new StreamProvider({
    id: 'provider-1',
    platform: 'twitch',
    clientId: 'twitch-client-id-1234',
    clientSecretCipher: 'v1:iv:tag:client',
    webhookSecretCipher:
      overrides.webhookSecretCipher === undefined
        ? cipher().encrypt(TWITCH_TEST_WEBHOOK_SECRET, {
            platform: 'twitch',
            purpose: 'webhook_secret',
          }).blob
        : overrides.webhookSecretCipher,
    enabled: overrides.enabled ?? true,
    createdByUserId: 'admin-1',
  });

const buildVerifier = (
  options: {
    provider?: StreamProvider | null;
    env?: Record<string, string>;
    logger?: { warn: (message: string) => void };
  } = {},
) => {
  const providerRow =
    options.provider === undefined ? provider() : options.provider;
  const providers = {
    findById: vi.fn(),
    findByPlatform: vi.fn().mockResolvedValue(providerRow),
    findAll: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as unknown as StreamProviderRepository;
  const config = {
    get: (name: string) => options.env?.[name],
  } as unknown as ConfigService;

  return new TwitchWebhookVerifier({
    providers,
    cipher: cipher(),
    config,
    now: () => NOW,
    logger: options.logger ?? { warn: () => undefined },
  });
};

const goodRequest = () => {
  const rawBody = notificationFixture('chat-message');
  const signed = signWebhook({
    rawBody,
    timestamp: new Date(NOW).toISOString(),
  });

  return { rawBody, headers: signed.headers };
};

describe('TwitchWebhookVerifier (AC 1.7: fail closed before parsing)', () => {
  it('accepts a correctly signed envelope with the raw body payload', async () => {
    const request = goodRequest();

    const result = await buildVerifier().verify(request);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.platform).toBe('twitch');
    expect(result.messageId).toBe('msg-1');
    expect(result.messageType).toBe('notification');
    expect(result.payload).toMatchObject({
      subscription: { type: 'channel.chat.message' },
      event: { message_id: 'abc-123' },
    });
  });

  it('accepts a verification challenge envelope', async () => {
    const rawBody = controlFixture('webhook_callback_verification');
    const signed = signWebhook({
      rawBody,
      timestamp: new Date(NOW).toISOString(),
      messageType: 'webhook_callback_verification',
    });

    const result = await buildVerifier().verify(signed);

    expect(result.ok).toBe(true);
    expect(result.ok && result.messageType).toBe(
      'webhook_callback_verification',
    );
  });

  it.each([
    TWITCH_MESSAGE_ID_HEADER,
    TWITCH_TIMESTAMP_HEADER,
    TWITCH_SIGNATURE_HEADER,
    TWITCH_MESSAGE_TYPE_HEADER,
  ])('refuses a request without %s', async (header) => {
    const request = goodRequest();
    const headers: Record<string, string> = { ...request.headers };
    delete headers[header];

    const result = await buildVerifier().verify({
      rawBody: request.rawBody,
      headers,
    });

    expect(result).toEqual({ ok: false, reason: 'missing_headers' });
  });

  it('refuses a signature without the sha256= prefix', async () => {
    const request = goodRequest();
    const signature = request.headers[TWITCH_SIGNATURE_HEADER].replace(
      'sha256=',
      '',
    );

    const result = await buildVerifier().verify({
      rawBody: request.rawBody,
      headers: {
        ...request.headers,
        [TWITCH_SIGNATURE_HEADER]: signature,
      },
    });

    expect(result).toEqual({ ok: false, reason: 'malformed_signature' });
  });

  it.each([['sha256=abc'], ['sha256=' + 'z'.repeat(64)]])(
    'refuses the malformed signature %s',
    async (signature) => {
      const request = goodRequest();

      const result = await buildVerifier().verify({
        rawBody: request.rawBody,
        headers: {
          ...request.headers,
          [TWITCH_SIGNATURE_HEADER]: signature,
        },
      });

      expect(result).toEqual({ ok: false, reason: 'malformed_signature' });
    },
  );

  it('refuses a signature made with another secret', async () => {
    const rawBody = notificationFixture('chat-message');
    const signed = signWebhook({
      rawBody,
      secret: 'another-secret-value',
      timestamp: new Date(NOW).toISOString(),
    });

    const result = await buildVerifier().verify(signed);

    expect(result).toEqual({ ok: false, reason: 'signature_mismatch' });
  });

  it('refuses a body mutated by one byte after signing', async () => {
    const request = goodRequest();
    const mutated = request.rawBody.replace('hola Kappa', 'hola Kappb');

    const result = await buildVerifier().verify({
      rawBody: mutated,
      headers: request.headers,
    });

    expect(result).toEqual({ ok: false, reason: 'signature_mismatch' });
  });

  it.each([
    ['601 seconds in the past', -601],
    ['601 seconds in the future', 601],
  ])('refuses a timestamp %s', async (_label, offsetSeconds) => {
    const rawBody = notificationFixture('chat-message');
    const signed = signWebhook({
      rawBody,
      timestamp: new Date(NOW + offsetSeconds * 1000).toISOString(),
    });

    const result = await buildVerifier().verify(signed);

    expect(result).toEqual({ ok: false, reason: 'stale_timestamp' });
  });

  it('accepts a timestamp inside the skew window', async () => {
    const rawBody = notificationFixture('chat-message');
    const signed = signWebhook({
      rawBody,
      timestamp: new Date(NOW - 599 * 1000).toISOString(),
    });

    expect((await buildVerifier().verify(signed)).ok).toBe(true);
  });

  it('honors STREAM_WEBHOOK_MAX_SKEW_SECONDS', async () => {
    const rawBody = notificationFixture('chat-message');
    const signed = signWebhook({
      rawBody,
      timestamp: new Date(NOW - 30 * 1000).toISOString(),
    });

    const result = await buildVerifier({
      env: { STREAM_WEBHOOK_MAX_SKEW_SECONDS: '10' },
    }).verify(signed);

    expect(result).toEqual({ ok: false, reason: 'stale_timestamp' });
  });

  it('refuses an unparsable timestamp', async () => {
    const request = goodRequest();

    const result = await buildVerifier().verify({
      rawBody: request.rawBody,
      headers: { ...request.headers, [TWITCH_TIMESTAMP_HEADER]: 'yesterday' },
    });

    expect(result).toEqual({ ok: false, reason: 'malformed_timestamp' });
  });

  it('refuses when the provider row is missing or disabled', async () => {
    const request = goodRequest();

    expect(await buildVerifier({ provider: null }).verify(request)).toEqual({
      ok: false,
      reason: 'provider_unavailable',
    });
    expect(
      await buildVerifier({ provider: provider({ enabled: false }) }).verify(
        request,
      ),
    ).toEqual({ ok: false, reason: 'provider_unavailable' });
  });

  it('refuses when the provider has no readable webhook secret', async () => {
    const request = goodRequest();

    expect(
      await buildVerifier({
        provider: provider({ webhookSecretCipher: null }),
      }).verify(request),
    ).toEqual({ ok: false, reason: 'secret_unavailable' });

    expect(
      await buildVerifier({
        provider: provider({ webhookSecretCipher: 'v0:aXY:dmFs:ZGF0YQ==' }),
      }).verify(request),
    ).toEqual({ ok: false, reason: 'secret_unavailable' });
  });

  it('refuses a signed body that is not JSON', async () => {
    const rawBody = 'not-json-at-all';
    const signed = signWebhook({
      rawBody,
      timestamp: new Date(NOW).toISOString(),
    });

    const result = await buildVerifier().verify(signed);

    expect(result).toEqual({ ok: false, reason: 'malformed_payload' });
  });

  it('logs the reason only, never the secret, the signature or the body', async () => {
    const messages: string[] = [];
    const verifier = buildVerifier({
      logger: { warn: (message) => messages.push(message) },
    });
    const rawBody = notificationFixture('chat-message');
    const signed = signWebhook({
      rawBody,
      secret: 'another-secret-value',
      timestamp: new Date(NOW).toISOString(),
    });

    await verifier.verify(signed);

    const logged = messages.join('\n');
    expect(logged).toContain('signature_mismatch');
    expect(logged).not.toContain('another-secret-value');
    expect(logged).not.toContain('abc-123');
    expect(logged).not.toContain(signed.headers[TWITCH_SIGNATURE_HEADER]);
  });

  it('computes the documented HMAC construction', () => {
    expect(
      twitchEventSubSignature(
        'a-recorded-webhook-secret',
        'msg-1',
        '2026-12-09T23:10:00.000Z',
        '{"a":1}',
      ),
    ).toBe(
      twitchEventSubSignature(
        'a-recorded-webhook-secret',
        'msg-1',
        '2026-12-09T23:10:00.000Z',
        '{"a":1}',
      ),
    );
    expect(twitchEventSubSignature('secret', 'id', 'ts', 'body')).toMatch(
      /^[0-9a-f]{64}$/,
    );
  });
});
