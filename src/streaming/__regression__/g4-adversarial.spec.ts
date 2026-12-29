/**
 * G4 independent verifier probes (scratch only, never committed).
 * HTTP-level adversarial probes of POST /api/v1/webhooks/twitch through the
 * real Fastify adapter, the real body parsers, the real guard, the real
 * verifier, the real controller and the real ingest use case.
 */
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { Role } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import { RolesGuard } from '../../auth/roles.guard';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { registerBodyParsers } from '../../body-parsers';
import { StreamProvider } from '../domain/stream-provider';
import { ActHoldGate } from '../application/services/act-hold-gate';
import { InMemoryDedupeStore } from '../application/services/in-memory-dedupe.store';
import { StreamEventDedupeStore } from '../application/ports/stream-event-dedupe.port';
import { StreamEventPublisher } from '../application/ports/stream-event-publisher.port';
import { StreamEventNormalizer } from '../application/ports/stream-event-normalizer.port';
import { StreamProviderRepository } from '../application/ports/stream-provider.repository.port';
import { IngestStreamEventUseCase } from '../application/use-cases/ingest-stream-event.use-case';
import { TwitchEventNormalizer } from '../infrastructure/adapters/twitch/twitch-event-normalizer';
import { TwitchWebhookVerifier } from '../infrastructure/adapters/twitch/twitch-webhook.verifier';
import { TwitchWebhookController } from '../infrastructure/controllers/twitch-webhook.controller';
import { StreamProvidersController } from '../infrastructure/controllers/stream-providers.controller';
import { StreamSubscriptionRepository } from '../application/ports/stream-subscription.repository.port';
import { TwitchEventSubSignatureGuard } from '../infrastructure/guards/twitch-eventsub-signature.guard';
import { AesGcmStreamSecretCipher } from '../infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';
import { StreamConnectionsController } from '../infrastructure/controllers/stream-connections.controller';
import { ReconcileStreamSubscriptionsUseCase } from '../application/use-cases/reconcile-stream-subscriptions.use-case';
import {
  TWITCH_TEST_WEBHOOK_SECRET,
  controlFixture,
  notificationFixture,
  signWebhook,
} from '../infrastructure/adapters/twitch/__fixtures__/fixtures';

const KEY = Buffer.alloc(32, 12).toString('base64');
const NOW = Date.parse('2026-12-09T23:10:00.000Z');

const cipher = new AesGcmStreamSecretCipher({
  currentKeyId: 'v1',
  keys: { v1: KEY },
});

const makeProvider = (enabled = true) =>
  new StreamProvider({
    id: 'provider-1',
    platform: 'twitch',
    clientId: 'twitch-client-id-1234',
    clientSecretCipher: 'v1:iv:tag:client',
    webhookSecretCipher: cipher.encrypt(TWITCH_TEST_WEBHOOK_SECRET, {
      platform: 'twitch',
      purpose: 'webhook_secret',
    }).blob,
    enabled,
    createdByUserId: 'admin-1',
  });

interface Harness {
  app: NestFastifyApplication;
  published: unknown[];
  dedupe: InMemoryDedupeStore;
  gate: ActHoldGate;
  subs: {
    markRevoked: ReturnType<typeof vi.fn>;
    deleteByProvider: ReturnType<typeof vi.fn>;
  };
  reconcileExecute: ReturnType<typeof vi.fn>;
  setProvider: (provider: StreamProvider | null) => void;
  post: (input: {
    rawBody: string;
    headers: Record<string, string>;
  }) => Promise<{ status: number; body: string; contentType: string }>;
}

const buildApp = async (): Promise<Harness> => {
  const published: unknown[] = [];
  const dedupe = new InMemoryDedupeStore({ now: () => NOW });
  const gate = new ActHoldGate({
    holdMs: 50,
    ledgerTtlMs: 60_000,
    onLatePublish: (event) => {
      published.push(event);
    },
    now: () => NOW,
  });
  const publisher = {
    publish: (event: unknown) => {
      published.push(event);
      return {
        id: 'e-1',
        seq: 1,
        kind: 'chat' as const,
        event: event as never,
      };
    },
    subscribe: () => ({ close: () => undefined }),
    snapshot: () => ({ published: published.length }),
  } as unknown as StreamEventPublisher;

  const markRevoked = vi.fn().mockResolvedValue(true);
  const deleteByProvider = vi.fn().mockResolvedValue(0);
  const subs = {
    markRevoked,
    deleteByProvider,
    deleteByExternalId: vi.fn().mockResolvedValue(true),
    findByProvider: vi.fn().mockResolvedValue([]),
  } as unknown as StreamSubscriptionRepository;

  const reconcileExecute = vi.fn().mockResolvedValue({
    status: 'reconciled',
    summary: { created: 0, deleted: 0, unchanged: 0, failed: 0, enabled: 0 },
  });
  const reconcile = {
    execute: reconcileExecute,
  } as unknown as ReconcileStreamSubscriptionsUseCase;

  let providerRow: StreamProvider | null = makeProvider();
  const providers = {
    findById: vi.fn(),
    findByPlatform: vi.fn().mockImplementation(async () => providerRow),
    findAll: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as unknown as StreamProviderRepository;

  const verifier = new TwitchWebhookVerifier({
    providers,
    cipher,
    config: { get: () => undefined } as unknown as ConfigService,
    now: () => NOW,
  });

  const moduleRef = await Test.createTestingModule({
    controllers: [TwitchWebhookController],
    providers: [
      TwitchEventSubSignatureGuard,
      IngestStreamEventUseCase,
      { provide: TwitchWebhookVerifier, useValue: verifier },
      { provide: StreamSubscriptionRepository, useValue: subs },
      { provide: StreamEventDedupeStore, useValue: dedupe },
      { provide: ActHoldGate, useValue: gate },
      { provide: StreamEventPublisher, useValue: publisher },
      {
        provide: StreamEventNormalizer,
        useValue: [new TwitchEventNormalizer({ now: () => NOW })],
      },
      { provide: ReconcileStreamSubscriptionsUseCase, useValue: reconcile },
    ],
  }).compile();

  const adapter = new FastifyAdapter();
  registerBodyParsers(adapter);
  const app = moduleRef.createNestApplication<NestFastifyApplication>(adapter);
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return {
    app,
    published,
    dedupe,
    gate,
    subs: { markRevoked, deleteByProvider },
    reconcileExecute,
    setProvider: (p) => {
      providerRow = p;
    },
    post: async ({ rawBody, headers }) => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/twitch',
        headers: { 'content-type': 'application/json', ...headers },
        payload: rawBody,
      });

      return {
        status: response.statusCode,
        body: response.body,
        contentType: response.headers['content-type'] ?? '',
      };
    },
  };
};

const signedNotification = (overrides: Record<string, string> = {}) => {
  const rawBody = notificationFixture('chat-message');
  const signed = signWebhook({
    rawBody,
    timestamp: new Date(NOW).toISOString(),
  });

  return { rawBody, headers: { ...signed.headers, ...overrides } };
};

describe('G4 verifier probes: POST /api/v1/webhooks/twitch (HTTP level)', () => {
  it('accepts a correctly signed notification and publishes one chat frame', async () => {
    const h = await buildApp();
    const request = signedNotification();

    const r = await h.post(request);

    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ status: 'processed' });
    expect(h.published).toHaveLength(1);
    await h.app.close();
  });

  it('hashes the exact raw bytes, not a re-serialization (P: body parser)', async () => {
    const h = await buildApp();
    // Non-canonical JSON: JSON.stringify(JSON.parse(x)) !== x
    const rawBody = notificationFixture('chat-message').replace(
      '"subscription"',
      '  "subscription"  ',
    );
    expect(JSON.stringify(JSON.parse(rawBody))).not.toBe(rawBody);
    const signed = signWebhook({
      rawBody,
      timestamp: new Date(NOW).toISOString(),
    });

    const r = await h.post({ rawBody, headers: signed.headers });

    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ status: 'processed' });
    await h.app.close();
  });

  it('accepts headers in mixed case', async () => {
    const h = await buildApp();
    const signed = signWebhook({
      rawBody: notificationFixture('chat-message'),
      timestamp: new Date(NOW).toISOString(),
    });
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(signed.headers)) {
      const mixed = key
        .split('-')
        .map((part, i) => (i % 2 === 0 ? part.toUpperCase() : part))
        .join('-');
      headers[mixed] = value;
    }

    const r = await h.post({ rawBody: signed.rawBody, headers });

    expect(r.status).toBe(200);
    await h.app.close();
  });

  it.each([
    [
      'missing id',
      (h: Harness) =>
        h.post({
          ...signedNotification(),
          headers: {
            ...signedNotification().headers,
            'twitch-eventsub-message-id': '',
          },
        }),
    ],
  ])('is setup sanity: empty header value is missing (%s)', async (_l, run) => {
    const h = await buildApp();
    const r = await run(h);
    expect(r.status).toBe(401);
    await h.app.close();
  });

  it('rejects a duplicated (comma-joined) signature header', async () => {
    const h = await buildApp();
    const request = signedNotification();
    const sig = String(request.headers['twitch-eventsub-message-signature']);

    const r = await h.post({
      rawBody: request.rawBody,
      headers: {
        ...request.headers,
        'twitch-eventsub-message-signature': `${sig}, ${sig}`,
      },
    });

    expect(r.status).toBe(401);
    expect(JSON.parse(r.body)).toEqual({
      status: 'error',
      reason: 'malformed_signature',
    });
    expect(h.published).toHaveLength(0);
    expect(h.dedupe.snapshot().size).toBe(0);
    await h.app.close();
  });

  it('rejects an equal-length but wrong signature and a truncated one', async () => {
    const h = await buildApp();
    const request = signedNotification();
    const wrong =
      'sha256=' +
      request.headers['twitch-eventsub-message-signature']
        .slice(7)
        .split('')
        .reverse()
        .join('');

    const r1 = await h.post({
      rawBody: request.rawBody,
      headers: {
        ...request.headers,
        'twitch-eventsub-message-signature': wrong,
      },
    });
    const r2 = await h.post({
      rawBody: request.rawBody,
      headers: {
        ...request.headers,
        'twitch-eventsub-message-signature': 'sha256=abcd',
      },
    });

    expect(r1.status).toBe(401);
    expect(JSON.parse(r1.body).reason).toBe('signature_mismatch');
    expect(r2.status).toBe(401);
    expect(JSON.parse(r2.body).reason).toBe('malformed_signature');
    expect(h.published).toHaveLength(0);
    expect(h.dedupe.snapshot().size).toBe(0);
    expect(h.gate.snapshot().ledgerSize).toBe(0);
    expect(h.subs.markRevoked).not.toHaveBeenCalled();
    await h.app.close();
  });

  it('rejects a "SHA256=" uppercase prefix as malformed', async () => {
    const h = await buildApp();
    const request = signedNotification();

    const r = await h.post({
      rawBody: request.rawBody,
      headers: {
        ...request.headers,
        'twitch-eventsub-message-signature':
          'SHA256=' +
          request.headers['twitch-eventsub-message-signature'].slice(7),
      },
    });

    expect(r.status).toBe(401);
    expect(JSON.parse(r.body).reason).toBe('malformed_signature');
    await h.app.close();
  });

  it.each([
    ['malformed (NaN)', 'yesterday'],
    ['empty-ish', ''],
  ])('rejects a %s timestamp', async (_l, ts) => {
    const h = await buildApp();
    const request = signedNotification();

    const r = await h.post({
      rawBody: request.rawBody,
      headers: { ...request.headers, 'twitch-eventsub-message-timestamp': ts },
    });

    expect(r.status).toBe(401);
    expect(JSON.parse(r.body).reason).toBe(
      ts === '' ? 'missing_headers' : 'malformed_timestamp',
    );
    await h.app.close();
  });

  it('accepts RFC3339 fractional seconds and rejects 601s skew both ways', async () => {
    const h = await buildApp();
    const base = notificationFixture('chat-message');

    const frac = signWebhook({
      rawBody: base,
      timestamp: '2026-12-09T23:10:00.123456Z',
    });
    expect((await h.post(frac)).status).toBe(200);

    const past = signWebhook({
      rawBody: base,
      messageId: 'msg-past',
      timestamp: new Date(NOW - 601_000).toISOString(),
    });
    const rp = await h.post(past);
    expect(rp.status).toBe(401);
    expect(JSON.parse(rp.body).reason).toBe('stale_timestamp');

    const future = signWebhook({
      rawBody: base,
      messageId: 'msg-future',
      timestamp: new Date(NOW + 601_000).toISOString(),
    });
    const rf = await h.post(future);
    expect(rf.status).toBe(401);
    expect(JSON.parse(rf.body).reason).toBe('stale_timestamp');

    expect(h.published).toHaveLength(1);
    await h.app.close();
  });

  it('replay of the same message id after success: ignored, nothing published', async () => {
    const h = await buildApp();
    const request = signedNotification();

    await h.post(request);
    const r2 = await h.post(request);

    expect(r2.status).toBe(200);
    expect(JSON.parse(r2.body)).toEqual({
      status: 'ignored',
      reason: 'duplicate',
    });
    expect(h.published).toHaveLength(1);
    await h.app.close();
  });

  it('replay after a rejection: no dedupe entry, valid retry processes', async () => {
    const h = await buildApp();
    const request = signedNotification();

    // Rejected first (bad signature): nothing recorded.
    await h.post({
      rawBody: request.rawBody,
      headers: {
        ...request.headers,
        'twitch-eventsub-message-signature': 'sha256=' + '0'.repeat(64),
      },
    });
    expect(h.dedupe.snapshot().size).toBe(0);

    const r2 = await h.post(request);
    expect(r2.status).toBe(200);
    expect(JSON.parse(r2.body)).toEqual({ status: 'processed' });
    expect(h.published).toHaveLength(1);
    await h.app.close();
  });

  it('a valid signature is refused when the provider is disabled or deleted', async () => {
    const h = await buildApp();
    const request = signedNotification();

    h.setProvider(makeProvider(false));
    const r1 = await h.post(request);
    expect(r1.status).toBe(401);
    expect(JSON.parse(r1.body).reason).toBe('provider_unavailable');

    h.setProvider(null);
    const r2 = await h.post(request);
    expect(r2.status).toBe(401);
    expect(JSON.parse(r2.body).reason).toBe('provider_unavailable');

    expect(h.published).toHaveLength(0);
    expect(h.dedupe.snapshot().size).toBe(0);
    await h.app.close();
  });

  it('refuses an oversized body before any verification', async () => {
    const h = await buildApp();
    const big = 'x'.repeat(2 * 1024 * 1024);
    const signed = signWebhook({
      rawBody: big,
      timestamp: new Date(NOW).toISOString(),
    });

    const r = await h.post(signed);

    expect(r.status).toBe(413);
    expect(h.published).toHaveLength(0);
    await h.app.close();
  });

  it('refuses a validly signed non-JSON body as malformed_payload', async () => {
    const h = await buildApp();
    const signed = signWebhook({
      rawBody: 'this is not json',
      timestamp: new Date(NOW).toISOString(),
    });

    const r = await h.post(signed);

    expect(r.status).toBe(401);
    expect(JSON.parse(r.body).reason).toBe('malformed_payload');
    expect(h.published).toHaveLength(0);
    expect(h.dedupe.snapshot().size).toBe(0);
    await h.app.close();
  });

  it('the 401 body leaks no secret, signature or payload content', async () => {
    const h = await buildApp();
    const request = signedNotification();
    const sig = request.headers['twitch-eventsub-message-signature'];

    const r = await h.post({
      rawBody: request.rawBody,
      headers: {
        ...request.headers,
        'twitch-eventsub-message-signature': 'sha256=' + '0'.repeat(64),
      },
    });

    expect(r.status).toBe(401);
    expect(r.body).not.toContain(sig.slice(7));
    expect(r.body).not.toContain(TWITCH_TEST_WEBHOOK_SECRET);
    expect(r.body).not.toContain('hola Kappa');
    expect(Object.keys(JSON.parse(r.body)).sort()).toEqual([
      'reason',
      'status',
    ]);
    await h.app.close();
  });

  // ---- Challenge echo ----

  it('echoes the challenge byte-equal as text/plain only with a valid signature', async () => {
    const h = await buildApp();
    const rawBody = controlFixture('webhook_callback_verification');
    const signed = signWebhook({
      rawBody,
      timestamp: new Date(NOW).toISOString(),
      messageType: 'webhook_callback_verification',
    });

    const r = await h.post(signed);
    expect(r.status).toBe(200);
    expect(r.contentType).toContain('text/plain');
    expect(r.body).toBe('pogchamp-challenge-8f2c1d');
    expect(h.published).toHaveLength(0);
    expect(h.dedupe.snapshot().size).toBe(0);

    // Without the secret: no reflection at all.
    const unsigned = signWebhook({
      rawBody: rawBody.replace(
        'pogchamp-challenge-8f2c1d',
        '<script>alert(1)</script>',
      ),
      secret: 'wrong-secret',
      timestamp: new Date(NOW).toISOString(),
      messageType: 'webhook_callback_verification',
    });
    const r2 = await h.post(unsigned);
    expect(r2.status).toBe(401);
    expect(r2.body).not.toContain('<script>');
    await h.app.close();
  });

  // ---- Revocation ----

  it('only a signed revocation marks a subscription REVOKED and reconciles once', async () => {
    const h = await buildApp();
    const rawBody = controlFixture('revocation');
    const signed = signWebhook({
      rawBody,
      timestamp: new Date(NOW).toISOString(),
      messageType: 'revocation',
    });

    const r = await h.post(signed);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ status: 'revoked' });
    expect(h.subs.markRevoked).toHaveBeenCalledWith(
      'sub-chat-message',
      expect.any(Date),
    );
    expect(h.reconcileExecute).toHaveBeenCalledTimes(1);
    expect(h.published).toHaveLength(0);

    // Unsigned revocation: refused, nothing marked.
    const unsigned = signWebhook({
      rawBody,
      secret: 'wrong-secret',
      timestamp: new Date(NOW).toISOString(),
      messageType: 'revocation',
    });
    const r2 = await h.post(unsigned);
    expect(r2.status).toBe(401);
    expect(h.subs.markRevoked).toHaveBeenCalledTimes(1);
    await h.app.close();
  });

  // ---- Synthetic dedupe id collisions ----

  it('P-COLLISION (corrected by B1): two distinct identical-payload cheers both publish', async () => {
    const h = await buildApp();
    const rawBody = notificationFixture('cheer');
    const first = signWebhook({
      rawBody,
      messageId: 'delivery-1',
      timestamp: new Date(NOW).toISOString(),
    });
    const second = signWebhook({
      rawBody,
      messageId: 'delivery-2',
      timestamp: new Date(NOW).toISOString(),
    });

    const r1 = await h.post(first);
    const r2 = await h.post(second);

    expect(r1.status).toBe(200);
    expect(JSON.parse(r1.body)).toEqual({ status: 'processed' });
    expect(r2.status).toBe(200);
    // Two genuinely different cheers (same user, same bits, same message,
    // different deliveries) are two acts: both publish. The identity of an
    // id-less Twitch payload is its delivery, so the envelope becomes the
    // dedupe key and a retry of the same delivery is what dedupes.
    expect(JSON.parse(r2.body)).toEqual({ status: 'processed' });
    expect(h.published).toHaveLength(2);
    await h.app.close();
  });

  it('control: two cheers with different payloads publish two alerts', async () => {
    const h = await buildApp();
    const raw1 = notificationFixture('cheer');
    const raw2 = notificationFixture('cheer').replace(
      '"bits":500',
      '"bits":100',
    );
    const r1 = await h.post(
      signWebhook({
        rawBody: raw1,
        messageId: 'd1',
        timestamp: new Date(NOW).toISOString(),
      }),
    );
    const r2 = await h.post(
      signWebhook({
        rawBody: raw2,
        messageId: 'd2',
        timestamp: new Date(NOW).toISOString(),
      }),
    );

    expect(JSON.parse(r1.body)).toEqual({ status: 'processed' });
    expect(JSON.parse(r2.body)).toEqual({ status: 'processed' });
    expect(h.published).toHaveLength(2);
    await h.app.close();
  });

  // ---- Normalizer ----

  it('normalizes every fixture without throwing and keeps emotes valid; raw never in the feed json', async () => {
    const normalizer = new TwitchEventNormalizer({ now: () => NOW });
    const fixtures = notificationFixture as unknown as Record<string, string>;
    const names = Object.keys(
      (normalizer as unknown as {
        normalize: (raw: unknown) => { status: string };
      })
        ? fixtures
        : fixtures,
    );
    void names;
    const all = [
      'chat-message',
      'chat-message-cheer',
      'chat-notification-sub',
      'chat-notification-resub',
      'chat-notification-sub-gift',
      'chat-notification-community-sub-gift',
      'chat-notification-raid',
      'chat-notification-announcement',
      'follow',
      'subscribe',
      'subscription-gift',
      'subscription-message',
      'cheer',
      'raid',
    ] as const;

    for (const name of all) {
      const result = normalizer.normalize(
        JSON.parse(notificationFixture(name)),
      );
      expect(result.status).toBe('processed');
      if (result.status !== 'processed') {
        continue;
      }
      const event = result.notification.event;
      if (event.kind === 'chat') {
        let previousEnd = 0;
        for (const emote of event.message.emotes) {
          expect(emote.start).toBeGreaterThanOrEqual(0);
          expect(emote.start).toBeLessThan(emote.end);
          expect(emote.end).toBeLessThanOrEqual(event.message.text.length);
          expect(emote.start).toBeGreaterThanOrEqual(previousEnd); // sorted, non-overlapping
          expect(event.message.text.slice(emote.start, emote.end)).toBeTruthy();
          previousEnd = emote.end;
        }
        expect(JSON.stringify(event.message)).not.toContain('"raw"');
      } else {
        // Bits are not money: cheer keeps amount null and count = bits.
        if (event.alert.kind === 'cheer') {
          expect(event.alert.amount).toBeNull();
          expect(event.alert.count).toBe(500);
        }
        expect(JSON.stringify(event.alert)).not.toContain('"raw"');
      }
    }
  });

  it('emote offsets count UTF-16 code units across surrogate pairs', async () => {
    const h = await buildApp();
    const envelope = JSON.parse(notificationFixture('chat-message'));
    envelope.event.message = {
      text: '🔥 Kappa 🔥',
      fragments: [
        { type: 'text', text: '🔥 ' },
        {
          type: 'emote',
          text: 'Kappa',
          emote: {
            id: '25',
            emote_set_id: '0',
            owner_id: '0',
            format: ['static'],
          },
        },
        { type: 'text', text: ' 🔥' },
      ],
    };
    envelope.event.message_id = 'emoji-1';
    const rawBody = JSON.stringify(envelope);
    const signed = signWebhook({
      rawBody,
      messageId: 'delivery-emoji',
      timestamp: new Date(NOW).toISOString(),
    });

    const r = await h.post(signed);
    expect(r.status).toBe(200);

    const chat = h.published[0] as {
      kind: string;
      message: { text: string; emotes: { start: number; end: number }[] };
    };
    expect(chat.kind).toBe('chat');
    expect(chat.message.text).toBe('🔥 Kappa 🔥');
    expect(chat.message.emotes).toEqual([
      { id: '25', name: 'Kappa', start: 3, end: 8 },
    ]);
    expect(chat.message.text.slice(3, 8)).toBe('Kappa');
    await h.app.close();
  });

  it('unknown notice type inside chat.notification -> unknown alert with raw; unknown subscription type -> ignored', async () => {
    const h = await buildApp();
    const notice = JSON.parse(
      notificationFixture('chat-notification-announcement'),
    );
    notice.event.notice_type = 'brand_new_notice_type';
    const rawNotice = JSON.stringify(notice);
    const r1 = await h.post(
      signWebhook({
        rawBody: rawNotice,
        messageId: 'd-n1',
        timestamp: new Date(NOW).toISOString(),
      }),
    );
    expect(JSON.parse(r1.body)).toEqual({ status: 'processed' });
    const alert = h.published[0] as {
      kind: string;
      alert: { kind: string; raw: unknown };
    };
    expect(alert.kind).toBe('alert');
    expect(alert.alert.kind).toBe('unknown');
    expect(alert.alert.raw).toMatchObject({
      notice_type: 'brand_new_notice_type',
    });

    const unknownType = JSON.parse(notificationFixture('follow'));
    unknownType.subscription.type = 'channel.brand.new.event';
    const rawUnknown = JSON.stringify(unknownType);
    const r2 = await h.post(
      signWebhook({
        rawBody: rawUnknown,
        messageId: 'd-n2',
        timestamp: new Date(NOW).toISOString(),
      }),
    );
    expect(r2.status).toBe(200);
    expect(JSON.parse(r2.body)).toEqual({
      status: 'ignored',
      reason: 'unknown_event_type',
    });
    expect(h.published).toHaveLength(1);
    await h.app.close();
  });

  it('author color and names stay data: an invalid color is normalize_failed, not markup', async () => {
    const h = await buildApp();
    const envelope = JSON.parse(notificationFixture('chat-message'));
    envelope.event.color = 'javascript:alert(1)';
    envelope.event.message_id = 'bad-color-1';
    const rawBody = JSON.stringify(envelope);
    const r = await h.post(
      signWebhook({
        rawBody,
        messageId: 'd-c1',
        timestamp: new Date(NOW).toISOString(),
      }),
    );

    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({
      status: 'error',
      reason: 'normalize_failed',
    });
    expect(h.published).toHaveLength(0);
    await h.app.close();
  });
});

describe('G4 verifier probes: DELETE routes and guard metadata', () => {
  it('DELETE /streaming/providers/:platform and DELETE /streaming/connections/:platform require JWT + ADMIN', () => {
    for (const controller of [
      StreamProvidersController,
      StreamConnectionsController,
    ]) {
      const guards = Reflect.getMetadata(
        GUARDS_METADATA,
        controller,
      ) as unknown[];
      const roles = Reflect.getMetadata(ROLES_KEY, controller) as Role[];
      expect(guards).toContain(JwtAuthGuard);
      expect(guards).toContain(RolesGuard);
      expect(roles).toEqual([Role.ADMIN]);
    }
  });
});
