/**
 * G4 probes, part 3 (scratch only): internal-failure bubbling on the
 * revocation path (writer's stated risk).
 */
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { describe, expect, it, vi } from 'vitest';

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
import { StreamSubscriptionRepository } from '../application/ports/stream-subscription.repository.port';
import { TwitchEventSubSignatureGuard } from '../infrastructure/guards/twitch-eventsub-signature.guard';
import { AesGcmStreamSecretCipher } from '../infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';
import { ReconcileStreamSubscriptionsUseCase } from '../application/use-cases/reconcile-stream-subscriptions.use-case';
import {
  TWITCH_TEST_WEBHOOK_SECRET,
  controlFixture,
  signWebhook,
} from '../infrastructure/adapters/twitch/__fixtures__/fixtures';

const NOW = Date.parse('2026-12-09T23:10:00.000Z');

const buildApp = async (
  subs: StreamSubscriptionRepository,
  reconcile: ReconcileStreamSubscriptionsUseCase,
): Promise<NestFastifyApplication> => {
  const cipher = new AesGcmStreamSecretCipher({
    currentKeyId: 'v1',
    keys: { v1: Buffer.alloc(32, 13).toString('base64') },
  });
  const providerRow = new StreamProvider({
    id: 'provider-1',
    platform: 'twitch',
    clientId: 'cid',
    clientSecretCipher: 'v1:a:b:c',
    webhookSecretCipher: cipher.encrypt(TWITCH_TEST_WEBHOOK_SECRET, {
      platform: 'twitch',
      purpose: 'webhook_secret',
    }).blob,
    enabled: true,
    createdByUserId: 'admin-1',
  });
  const providers = {
    findById: vi.fn(),
    findByPlatform: vi.fn(async () => providerRow),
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
  const publisher = {
    publish: vi.fn(),
    subscribe: vi.fn(),
    snapshot: vi.fn(),
  } as unknown as StreamEventPublisher;

  const moduleRef = await Test.createTestingModule({
    controllers: [TwitchWebhookController],
    providers: [
      TwitchEventSubSignatureGuard,
      IngestStreamEventUseCase,
      { provide: TwitchWebhookVerifier, useValue: verifier },
      { provide: StreamSubscriptionRepository, useValue: subs },
      {
        provide: StreamEventDedupeStore,
        useValue: new InMemoryDedupeStore({ now: () => NOW }),
      },
      {
        provide: ActHoldGate,
        useValue: new ActHoldGate({
          holdMs: 50,
          onLatePublish: () => undefined,
          now: () => NOW,
        }),
      },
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

  return app;
};

const signedRevocation = () => {
  const rawBody = controlFixture('revocation');

  return signWebhook({
    rawBody,
    timestamp: new Date(NOW).toISOString(),
    messageType: 'revocation',
  });
};

describe('G4 probes: internal failure on the revocation path', () => {
  it('a markRevoked database failure bubbles as 500 with no secret in the body', async () => {
    const subs = {
      markRevoked: vi.fn().mockRejectedValue(new Error('db down')),
    } as unknown as StreamSubscriptionRepository;
    const reconcile = {
      execute: vi.fn(),
    } as unknown as ReconcileStreamSubscriptionsUseCase;
    const app = await buildApp(subs, reconcile);
    const signed = signedRevocation();

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/twitch',
      headers: { 'content-type': 'application/json', ...signed.headers },
      payload: signed.rawBody,
    });

    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain(TWITCH_TEST_WEBHOOK_SECRET);
    expect(response.body).not.toContain('sha256=');
    await app.close();
  });

  it('corrected by A4: no reconcile failure bubbles; the revocation always answers 200', async () => {
    const subs = {
      markRevoked: vi.fn().mockResolvedValue(true),
    } as unknown as StreamSubscriptionRepository;

    const nonDomain = {
      execute: vi.fn().mockRejectedValue(new Error('helix socket hung')),
    } as unknown as ReconcileStreamSubscriptionsUseCase;
    const app1 = await buildApp(subs, nonDomain);
    const signed1 = signedRevocation();
    const r1 = await app1.inject({
      method: 'POST',
      url: '/api/v1/webhooks/twitch',
      headers: { 'content-type': 'application/json', ...signed1.headers },
      payload: signed1.rawBody,
    });
    expect(r1.statusCode).toBe(200);
    expect(JSON.parse(r1.body)).toEqual({ status: 'revoked' });
    await app1.close();

    const { StreamingDomainError } =
      await import('../domain/streaming-domain-error');
    const domain = {
      execute: vi.fn().mockRejectedValue(new StreamingDomainError('skipped')),
    } as unknown as ReconcileStreamSubscriptionsUseCase;
    const app2 = await buildApp(subs, domain);
    const signed2 = signedRevocation();
    const r2 = await app2.inject({
      method: 'POST',
      url: '/api/v1/webhooks/twitch',
      headers: { 'content-type': 'application/json', ...signed2.headers },
      payload: signed2.rawBody,
    });
    expect(r2.statusCode).toBe(200);
    expect(JSON.parse(r2.body)).toEqual({ status: 'revoked' });
    await app2.close();
  });
});
