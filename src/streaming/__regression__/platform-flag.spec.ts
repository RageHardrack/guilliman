/**
 * G7: `STREAM_TWITCH_ENABLED` (Operations → Environment variables, default
 * enabled). With the flag off Guilliman makes **no outbound Twitch call**: no
 * app-token mint, no Helix reconcile, no credential validation or refresh and
 * no authorize link. The inbound path is untouched — a signed webhook still
 * verifies and ingests with the stored secret — and probe/status keep reporting
 * the stored state.
 *
 * It is the local loop's switch (S9, "sin tocar Twitch real"): dummy seeded
 * credentials must not make the boot reconcile or the hourly validation answer
 * `invalid_grant` and flip the connection to `degraded` behind the developer.
 */
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ServiceUnavailableException } from '@nestjs/common';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';

import { describe, expect, it, vi } from 'vitest';

import { registerBodyParsers } from '../../body-parsers';
import { StreamProvider } from '../domain/stream-provider';
import { StreamConnection } from '../domain/stream-connection';
import { ActHoldGate } from '../application/services/act-hold-gate';
import { StreamSource } from '../application/ports/stream-source.port';
import { OAuthStateStore } from '../application/services/oauth-state.store';
import { InMemoryDedupeStore } from '../application/services/in-memory-dedupe.store';
import { TwitchApiClient } from '../infrastructure/adapters/twitch/twitch-api.client';
import { StreamEventDedupeStore } from '../application/ports/stream-event-dedupe.port';
import { StreamPlatformSwitch } from '../application/services/platform-switch.service';
import { StreamEventPublisher } from '../application/ports/stream-event-publisher.port';
import { StreamEventNormalizer } from '../application/ports/stream-event-normalizer.port';
import { TwitchOAuthClient } from '../infrastructure/adapters/twitch/twitch-oauth.client';
import { StreamProviderRepository } from '../application/ports/stream-provider.repository.port';
import { GetStreamingProbeUseCase } from '../application/use-cases/get-streaming-probe.use-case';
import { IngestStreamEventUseCase } from '../application/use-cases/ingest-stream-event.use-case';
import { TwitchEventNormalizer } from '../infrastructure/adapters/twitch/twitch-event-normalizer';
import { TwitchWebhookVerifier } from '../infrastructure/adapters/twitch/twitch-webhook.verifier';
import { TwitchWebhookController } from '../infrastructure/controllers/twitch-webhook.controller';
import { GetStreamingStatusUseCase } from '../application/use-cases/get-streaming-status.use-case';
import { StreamConnectionRepository } from '../application/ports/stream-connection.repository.port';
import { StreamSubscriptionRepository } from '../application/ports/stream-subscription.repository.port';
import { TwitchEventSubSignatureGuard } from '../infrastructure/guards/twitch-eventsub-signature.guard';
import { ConnectStreamPlatformUseCase } from '../application/use-cases/connect-stream-platform.use-case';
import { AesGcmStreamSecretCipher } from '../infrastructure/adapters/crypto/aes-gcm-stream-secret.cipher';
import { RefreshStreamCredentialUseCase } from '../application/use-cases/refresh-stream-credential.use-case';
import { ReconcileStreamSubscriptionsUseCase } from '../application/use-cases/reconcile-stream-subscriptions.use-case';
import { TwitchEventSubSubscriptionManager } from '../infrastructure/adapters/twitch/twitch-eventsub-subscription.manager';
import {
  TWITCH_TEST_WEBHOOK_SECRET,
  notificationFixture,
  signWebhook,
} from '../infrastructure/adapters/twitch/__fixtures__/fixtures';

const KEY = Buffer.alloc(32, 41).toString('base64');
const NOW = Date.parse('2026-12-09T23:10:00.000Z');
const BROADCASTER_ID = '12345';

const cipher = () =>
  new AesGcmStreamSecretCipher({ currentKeyId: 'v1', keys: { v1: KEY } });

const configWith = (env: Record<string, string | undefined>): ConfigService =>
  ({ get: (name: string) => env[name] }) as unknown as ConfigService;

const flags = (enabled: boolean): Record<string, string> => ({
  STREAM_TWITCH_ENABLED: enabled ? 'true' : 'false',
  STREAM_PUBLIC_BASE_URL: 'http://localhost:3000',
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/**
 * Every Twitch host the adapters know, answered from memory; the spy itself is
 * the assertion ("no outbound call"), and nothing reaches the network.
 */
const requestUrl = (input: RequestInfo | URL): string =>
  typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;

const twitchFetch = () => {
  let created = 0;

  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input);
    if (url.includes('/oauth2/token')) {
      return jsonResponse({ access_token: 'app-token', expires_in: 3600 });
    }
    if (url.includes('/oauth2/validate')) {
      return jsonResponse({
        user_id: BROADCASTER_ID,
        scopes: [],
        expires_in: 3600,
      });
    }
    if (url.includes('/helix/eventsub/subscriptions')) {
      if (init?.method === 'POST') {
        created += 1;

        return jsonResponse({
          data: [
            {
              id: `sub-${created}`,
              status: 'enabled',
              type: 'channel.chat.message',
              version: '1',
              condition: { broadcaster_user_id: BROADCASTER_ID },
              transport: {
                callback: 'http://localhost:3000/api/v1/webhooks/twitch',
              },
            },
          ],
        });
      }

      return jsonResponse({ data: [], pagination: {} });
    }

    return jsonResponse({});
  });
};

const buildWorld = (options: { enabled: boolean }) => {
  const providerRow = new StreamProvider({
    id: 'provider-1',
    platform: 'twitch',
    clientId: 'local-dev-client-id',
    clientSecretCipher: cipher().encrypt('the-client-secret', {
      platform: 'twitch',
      purpose: 'client_secret',
    }).blob,
    webhookSecretCipher: cipher().encrypt(TWITCH_TEST_WEBHOOK_SECRET, {
      platform: 'twitch',
      purpose: 'webhook_secret',
    }).blob,
    enabled: true,
    createdByUserId: 'admin-1',
  });
  const connectionRow = new StreamConnection({
    id: 'connection-1',
    providerId: 'provider-1',
    externalChannelId: BROADCASTER_ID,
    displayName: 'hardrack',
    accessTokenCipher: cipher().encrypt('local-dev-access-token', {
      platform: 'twitch',
      purpose: 'access_token',
    }).blob,
    refreshTokenCipher: cipher().encrypt('local-dev-refresh-token', {
      platform: 'twitch',
      purpose: 'refresh_token',
    }).blob,
    state: 'ACTIVE',
  });

  const fetchSpy = twitchFetch();
  const config = configWith(flags(options.enabled));
  const platformSwitch = new StreamPlatformSwitch(config);
  const oauth = new TwitchOAuthClient({
    fetchImpl: fetchSpy as unknown as typeof fetch,
  });

  const subscriptions = {
    upsert: vi.fn().mockResolvedValue(undefined),
    findByProvider: vi.fn().mockResolvedValue([]),
    findByExternalId: vi.fn().mockResolvedValue(null),
    markFailed: vi.fn().mockResolvedValue(true),
    markRevoked: vi.fn().mockResolvedValue(true),
    touchDelivery: vi.fn().mockResolvedValue(undefined),
    deleteByExternalId: vi.fn().mockResolvedValue(true),
    deleteByProvider: vi.fn().mockResolvedValue(0),
    countByStatus: vi
      .fn()
      .mockResolvedValue({ enabled: 8, pending: 0, revoked: 0, failed: 0 }),
  } as unknown as StreamSubscriptionRepository;

  const providers = {
    findByPlatform: vi.fn().mockResolvedValue(providerRow),
    findById: vi.fn().mockResolvedValue(providerRow),
    findAll: vi.fn().mockResolvedValue([providerRow]),
  } as unknown as StreamProviderRepository;

  const markState = vi
    .fn()
    .mockImplementation(
      (_id: string, state: 'ACTIVE' | 'DEGRADED' | 'REVOKED') =>
        Promise.resolve(
          new StreamConnection({
            id: connectionRow.id,
            providerId: connectionRow.providerId,
            externalChannelId: connectionRow.externalChannelId,
            displayName: connectionRow.displayName,
            accessTokenCipher: connectionRow.accessTokenCipher,
            refreshTokenCipher: connectionRow.refreshTokenCipher,
            state,
          }),
        ),
    );
  const connections = {
    findByProvider: vi.fn().mockResolvedValue([connectionRow]),
    findById: vi.fn().mockResolvedValue(connectionRow),
    markState,
    rotateTokens: vi.fn().mockResolvedValue(true),
    upsert: vi.fn().mockResolvedValue(connectionRow),
  } as unknown as StreamConnectionRepository;

  const publishStatus = vi.fn();
  const publisher = {
    publish: vi.fn(),
    publishStatus,
    subscribe: vi.fn().mockReturnValue({ close: () => undefined }),
    snapshot: vi.fn().mockReturnValue({
      epoch: 'epoch-1',
      seq: 0,
      clients: 0,
      droppedChat: 0,
      droppedAlerts: 0,
      droppedDuplicates: 0,
      slowConsumersClosed: 0,
    }),
  } as unknown as StreamEventPublisher;

  const manager = new TwitchEventSubSubscriptionManager({
    api: new TwitchApiClient({
      fetchImpl: fetchSpy as unknown as typeof fetch,
      logger: { warn: () => undefined },
    }),
    subscriptions,
    logger: { warn: () => undefined },
  });
  const reconciliations = new ReconcileStreamSubscriptionsUseCase(
    providers,
    connections,
    cipher(),
    config,
    [oauth],
    [manager],
    publisher,
    platformSwitch,
  );
  const refresh = new RefreshStreamCredentialUseCase(
    providers,
    connections,
    cipher(),
    [oauth],
    publisher,
    reconciliations,
    platformSwitch,
  );
  const stateStore = new OAuthStateStore({ now: () => NOW });
  const connect = new ConnectStreamPlatformUseCase(
    providers,
    connections,
    cipher(),
    stateStore,
    config,
    [oauth],
    reconciliations,
    platformSwitch,
  );

  return {
    fetchSpy,
    markState,
    publishStatus,
    connectionRow,
    subscriptions,
    providers,
    connections,
    publisher,
    platformSwitch,
    manager,
    reconciliations,
    refresh,
    connect,
    stateStore,
  };
};

const isServiceUnavailable = (error: unknown): boolean =>
  error instanceof ServiceUnavailableException;

describe('STREAM_TWITCH_ENABLED=false: no outbound Twitch call', () => {
  it('skips the reconcile before reading the provider and mints no app token', async () => {
    const world = buildWorld({ enabled: false });

    await expect(world.reconciliations.execute('twitch')).resolves.toEqual({
      status: 'skipped',
      reason: 'platform_disabled',
    });
    expect(world.fetchSpy).not.toHaveBeenCalled();
    expect(world.providers.findByPlatform).not.toHaveBeenCalled();
    expect(world.markState).not.toHaveBeenCalled();
    expect(world.publishStatus).not.toHaveBeenCalled();
  });

  it('removes no platform subscriptions when the provider is deleted', async () => {
    const world = buildWorld({ enabled: false });

    await expect(world.reconciliations.removeAll('twitch')).resolves.toEqual({
      status: 'skipped',
      reason: 'platform_disabled',
    });
    expect(world.fetchSpy).not.toHaveBeenCalled();
    expect(world.markState).not.toHaveBeenCalled();
  });

  it('never validates or refreshes a credential, so the connection keeps its state (F2)', async () => {
    const world = buildWorld({ enabled: false });

    await expect(world.refresh.validateAll()).resolves.toEqual({
      checked: 0,
      refreshed: 0,
      degraded: 0,
    });
    expect(world.fetchSpy).not.toHaveBeenCalled();
    expect(world.markState).not.toHaveBeenCalled();
    expect(world.connectionRow.state).toBe('ACTIVE');
  });

  it('returns the stored connection untouched on an explicit refresh', async () => {
    const world = buildWorld({ enabled: false });

    await expect(world.refresh.refresh(world.connectionRow)).resolves.toBe(
      world.connectionRow,
    );
    expect(world.fetchSpy).not.toHaveBeenCalled();
    expect(world.markState).not.toHaveBeenCalled();
  });

  it('answers 503 platform_disabled on authorize and issues no state', async () => {
    const world = buildWorld({ enabled: false });
    const issue = vi.spyOn(world.stateStore, 'issue');

    const error = await world.connect
      .authorize({ platform: 'twitch' })
      .catch((caught: unknown) => caught);

    expect(isServiceUnavailable(error)).toBe(true);
    expect((error as ServiceUnavailableException).getResponse()).toEqual({
      status: 'error',
      reason: 'platform_disabled',
    });
    expect(issue).not.toHaveBeenCalled();
    expect(world.fetchSpy).not.toHaveBeenCalled();
  });

  it('answers 503 platform_disabled on the OAuth callback before consuming the state', async () => {
    const world = buildWorld({ enabled: false });
    const consume = vi.spyOn(world.stateStore, 'consume');

    const error = await world.connect
      .complete({ platform: 'twitch', code: 'code-1', state: 'state-1' })
      .catch((caught: unknown) => caught);

    expect(isServiceUnavailable(error)).toBe(true);
    expect((error as ServiceUnavailableException).getResponse()).toEqual({
      status: 'error',
      reason: 'platform_disabled',
    });
    expect(consume).not.toHaveBeenCalled();
    expect(world.fetchSpy).not.toHaveBeenCalled();
  });

  it('still reports the stored state in probe and status', async () => {
    const world = buildWorld({ enabled: false });
    const probe = new GetStreamingProbeUseCase(
      world.providers,
      world.connections,
      world.subscriptions,
      [world.manager],
    );
    const status = new GetStreamingStatusUseCase(
      world.providers,
      world.connections,
      world.subscriptions,
      [
        {
          platform: 'twitch',
          capabilities: { transport: 'inbound-webhook' },
        } as unknown as StreamSource,
      ],
      world.publisher,
    );

    await expect(probe.execute()).resolves.toEqual({
      healthy: true,
      view: { status: 'ok', platforms: { twitch: 'connected' } },
    });
    expect((await status.execute()).platforms).toEqual([
      expect.objectContaining({
        platform: 'twitch',
        state: 'connected',
        transport: 'inbound-webhook',
        subscriptions: { enabled: 8, pending: 0, revoked: 0, failed: 0 },
      }),
    ]);
    expect(world.fetchSpy).not.toHaveBeenCalled();
  });
});

describe('STREAM_TWITCH_ENABLED enabled (default): the hub still calls Twitch', () => {
  it('mints the app token and reconciles the desired set', async () => {
    const world = buildWorld({ enabled: true });

    const result = await world.reconciliations.execute('twitch');

    expect(result.status).toBe('reconciled');
    expect(world.fetchSpy).toHaveBeenCalled();
    expect(
      world.fetchSpy.mock.calls.some(([input]) =>
        requestUrl(input).includes('/oauth2/token'),
      ),
    ).toBe(true);
  });

  it('validates and refreshes as before', async () => {
    const world = buildWorld({ enabled: true });

    await world.refresh.validateAll();

    expect(world.fetchSpy).toHaveBeenCalled();
  });
});

const buildWebhookApp = async (enabled: string) => {
  const published: unknown[] = [];
  const dedupe = new InMemoryDedupeStore({ now: () => NOW });
  const gate = new ActHoldGate({
    holdMs: 10,
    ledgerTtlMs: 60_000,
    onLatePublish: (event) => {
      published.push(event);
    },
    now: () => NOW,
  });
  const publisher = {
    publish: (event: unknown) => {
      published.push(event);

      return { id: 'e-1', seq: 1, kind: 'chat', event };
    },
    publishStatus: () => undefined,
    snapshot: () => ({ published: published.length }),
  } as unknown as StreamEventPublisher;
  const providerRow = new StreamProvider({
    id: 'provider-1',
    platform: 'twitch',
    clientId: 'local-dev-client-id',
    clientSecretCipher: 'v1:iv:tag:client',
    webhookSecretCipher: cipher().encrypt(TWITCH_TEST_WEBHOOK_SECRET, {
      platform: 'twitch',
      purpose: 'webhook_secret',
    }).blob,
    enabled: true,
    createdByUserId: 'admin-1',
  });
  const providers = {
    findByPlatform: vi.fn().mockResolvedValue(providerRow),
  } as unknown as StreamProviderRepository;
  const subscriptions = {
    markRevoked: vi.fn().mockResolvedValue(true),
    deleteByExternalId: vi.fn().mockResolvedValue(true),
    findByProvider: vi.fn().mockResolvedValue([]),
  } as unknown as StreamSubscriptionRepository;
  const verifier = new TwitchWebhookVerifier({
    providers,
    cipher: cipher(),
    config: configWith({ STREAM_TWITCH_ENABLED: enabled }),
    now: () => NOW,
  });

  const moduleRef = await Test.createTestingModule({
    controllers: [TwitchWebhookController],
    providers: [
      TwitchEventSubSignatureGuard,
      IngestStreamEventUseCase,
      { provide: TwitchWebhookVerifier, useValue: verifier },
      { provide: StreamSubscriptionRepository, useValue: subscriptions },
      { provide: StreamEventDedupeStore, useValue: dedupe },
      { provide: ActHoldGate, useValue: gate },
      { provide: StreamEventPublisher, useValue: publisher },
      {
        provide: StreamEventNormalizer,
        useValue: [new TwitchEventNormalizer({ now: () => NOW })],
      },
      {
        provide: ReconcileStreamSubscriptionsUseCase,
        useValue: { execute: vi.fn().mockResolvedValue({ status: 'skipped' }) },
      },
    ],
  }).compile();

  const adapter = new FastifyAdapter();
  registerBodyParsers(adapter);
  const app = moduleRef.createNestApplication<NestFastifyApplication>(adapter);
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  return { app, published };
};

describe('STREAM_TWITCH_ENABLED=false: the inbound path is untouched', () => {
  it('still verifies a signed webhook and ingests one frame', async () => {
    const { app, published } = await buildWebhookApp('false');
    const rawBody = notificationFixture('chat-message');
    const signed = signWebhook({
      rawBody,
      timestamp: new Date(NOW).toISOString(),
    });

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/webhooks/twitch',
      headers: { 'content-type': 'application/json', ...signed.headers },
      payload: rawBody,
    });
    await app.close();

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ status: 'processed' });
    expect(published).toHaveLength(1);
  });
});
