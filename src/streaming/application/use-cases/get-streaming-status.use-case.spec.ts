import { describe, expect, it, vi } from 'vitest';

import { StreamSource } from '../ports/stream-source.port';
import { StreamProvider } from '../../domain/stream-provider';
import { StreamConnection } from '../../domain/stream-connection';
import { StreamEventPublisher } from '../ports/stream-event-publisher.port';
import { GetStreamingStatusUseCase } from './get-streaming-status.use-case';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import { StreamSubscriptionRepository } from '../ports/stream-subscription.repository.port';

const provider = (enabled = true) =>
  new StreamProvider({
    id: 'provider-1',
    platform: 'twitch',
    clientId: 'twitch-client-id-1234',
    clientSecretCipher: 'v1:iv:tag:client',
    enabled,
    createdByUserId: 'admin-1',
  });

const connection = (
  overrides: {
    state?: 'ACTIVE' | 'DEGRADED' | 'REVOKED';
    lastError?: string | null;
    expiresAt?: Date | null;
  } = {},
) =>
  new StreamConnection({
    id: 'connection-1',
    providerId: 'provider-1',
    externalChannelId: '12345',
    displayName: 'hardrack',
    accessTokenCipher: 'v1:iv:tag:access',
    refreshTokenCipher: 'v1:iv:tag:refresh',
    state: overrides.state ?? 'ACTIVE',
    lastError: overrides.lastError ?? null,
    expiresAt: overrides.expiresAt ?? null,
    updatedAt: new Date('2026-12-09T23:05:00.000Z'),
  });

const buildUseCase = (
  options: {
    providers?: StreamProvider[];
    connections?: StreamConnection[];
    counts?: {
      enabled: number;
      pending: number;
      revoked: number;
      failed: number;
    };
    lastDeliveryAt?: Date | null;
    sources?: StreamSource[];
    snapshot?: Record<string, unknown>;
  } = {},
) => {
  const providers = {
    findAll: vi.fn().mockResolvedValue(options.providers ?? [provider()]),
    findById: vi.fn(),
    findByPlatform: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as unknown as StreamProviderRepository;
  const connections = {
    findByProvider: vi
      .fn()
      .mockResolvedValue(options.connections ?? [connection()]),
    findById: vi.fn(),
    findByChannel: vi.fn(),
    upsert: vi.fn(),
    rotateTokens: vi.fn(),
    markState: vi.fn(),
    revoke: vi.fn(),
    deleteById: vi.fn(),
  } as unknown as StreamConnectionRepository;
  const lastDeliveryAt = options.lastDeliveryAt ?? null;
  const subscriptions = {
    findByProvider: vi.fn().mockResolvedValue([
      {
        externalSubscriptionId: 'tw-1',
        lastDeliveryAt,
        toJSON: () => ({}),
      },
    ]),
    countByStatus: vi
      .fn()
      .mockResolvedValue(
        options.counts ?? { enabled: 3, pending: 0, revoked: 0, failed: 1 },
      ),
    findByExternalId: vi.fn(),
    upsert: vi.fn(),
    markRevoked: vi.fn(),
    markFailed: vi.fn(),
    touchDelivery: vi.fn(),
    deleteByExternalId: vi.fn(),
    deleteByProvider: vi.fn(),
  } as unknown as StreamSubscriptionRepository;
  const sources = (options.sources ?? [
    {
      platform: 'twitch',
      capabilities: { transport: 'inbound-webhook' },
    },
  ]) as unknown as StreamSource[];
  const publisher = {
    snapshot: vi.fn().mockReturnValue(
      options.snapshot ?? {
        epoch: 'epoch-1',
        head: 4,
        size: 2,
        clients: 1,
        published: 4,
        droppedChat: 0,
        droppedAlerts: 0,
        droppedDuplicates: 0,
        slowConsumersClosed: 0,
      },
    ),
  } as unknown as StreamEventPublisher;

  return {
    subscriptions,
    useCase: new GetStreamingStatusUseCase(
      providers,
      connections,
      subscriptions,
      sources,
      publisher,
    ),
  };
};

describe('GetStreamingStatusUseCase (AC 1.17, 1.12)', () => {
  it('reports one masked entry per platform plus the feed counters', async () => {
    const { useCase } = buildUseCase({
      lastDeliveryAt: new Date('2026-12-09T23:09:00.000Z'),
    });

    const status = await useCase.execute();

    expect(status.platforms).toEqual([
      {
        platform: 'twitch',
        state: 'connected',
        transport: 'inbound-webhook',
        lastDeliveryAt: '2026-12-09T23:09:00.000Z',
        lastError: null,
        lastErrorAt: null,
        subscriptions: { enabled: 3, pending: 0, revoked: 0, failed: 1 },
      },
    ]);
    expect(status.feed).toMatchObject({
      epoch: 'epoch-1',
      clients: 1,
      head: 4,
    });
    expect(JSON.stringify(status)).not.toContain('v1:');
  });

  it('reports a degraded connection with its reason and timestamp', async () => {
    const { useCase } = buildUseCase({
      connections: [
        connection({ state: 'DEGRADED', lastError: 'invalid_grant' }),
      ],
    });

    const status = await useCase.execute();

    expect(status.platforms[0]).toMatchObject({
      state: 'degraded',
      lastError: 'invalid_grant',
      lastErrorAt: '2026-12-09T23:05:00.000Z',
    });
  });

  it('reports a platform with no connection and a disabled provider as disabled', async () => {
    const { useCase } = buildUseCase({
      connections: [],
      providers: [provider(false)],
    });

    const status = await useCase.execute();

    expect(status.platforms[0]).toMatchObject({ state: 'disabled' });
  });

  it('reports a revoked connection as disabled', async () => {
    const { useCase } = buildUseCase({
      connections: [connection({ state: 'REVOKED' })],
    });

    expect((await useCase.execute()).platforms[0].state).toBe('disabled');
  });

  it('answers a null transport when the platform has no source yet', async () => {
    const { useCase } = buildUseCase({ sources: [] });

    expect((await useCase.execute()).platforms[0].transport).toBeNull();
  });
});
