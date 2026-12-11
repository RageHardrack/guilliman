import { describe, expect, it, vi } from 'vitest';

import { StreamProvider } from '../../domain/stream-provider';
import { StreamConnection } from '../../domain/stream-connection';
import { GetStreamingProbeUseCase } from './get-streaming-probe.use-case';
import { StreamSubscriptionManager } from '../ports/subscription-manager.port';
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

const connection = (state: 'ACTIVE' | 'DEGRADED' | 'REVOKED' = 'ACTIVE') =>
  new StreamConnection({
    id: 'connection-1',
    providerId: 'provider-1',
    externalChannelId: '12345',
    displayName: 'hardrack',
    accessTokenCipher: 'v1:iv:tag:access',
    state,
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
    managers?: StreamSubscriptionManager[];
  } = {},
) => {
  const providers = {
    findAll: vi.fn().mockResolvedValue(options.providers ?? [provider()]),
  } as unknown as StreamProviderRepository;
  const connections = {
    findByProvider: vi
      .fn()
      .mockResolvedValue(options.connections ?? [connection()]),
  } as unknown as StreamConnectionRepository;
  const subscriptions = {
    countByStatus: vi
      .fn()
      .mockResolvedValue(
        options.counts ?? { enabled: 8, pending: 0, revoked: 0, failed: 0 },
      ),
  } as unknown as StreamSubscriptionRepository;
  const managers = (options.managers ?? [
    { platform: 'twitch', desiredSubscriptionCount: 8 },
  ]) as unknown as StreamSubscriptionManager[];

  return new GetStreamingProbeUseCase(
    providers,
    connections,
    subscriptions,
    managers,
  );
};

describe('GetStreamingProbeUseCase (AC 1.16)', () => {
  it('answers ok and connected when the desired set is fully enabled', async () => {
    const probe = buildUseCase();

    await expect(probe.execute()).resolves.toEqual({
      healthy: true,
      view: { status: 'ok', platforms: { twitch: 'connected' } },
    });
  });

  it('answers error when every platform is disabled', async () => {
    const probe = buildUseCase({ providers: [provider(false)] });

    await expect(probe.execute()).resolves.toEqual({
      healthy: false,
      view: { status: 'error', platforms: { twitch: 'disabled' } },
    });
  });

  it('answers degraded while the desired set is only partially enabled', async () => {
    const probe = buildUseCase({
      counts: { enabled: 7, pending: 0, revoked: 0, failed: 0 },
    });

    await expect(probe.execute()).resolves.toEqual({
      healthy: false,
      view: { status: 'error', platforms: { twitch: 'degraded' } },
    });
  });

  it('answers degraded when a subscription is FAILED', async () => {
    const probe = buildUseCase({
      counts: { enabled: 8, pending: 0, revoked: 0, failed: 1 },
    });

    expect((await probe.execute()).view.platforms.twitch).toBe('degraded');
  });

  it('answers disabled when there is no live connection', async () => {
    const probe = buildUseCase({ connections: [connection('REVOKED')] });

    expect((await probe.execute()).view.platforms.twitch).toBe('disabled');
  });

  it('answers disabled when the platform has no subscription manager yet', async () => {
    const probe = buildUseCase({ managers: [] });

    expect((await probe.execute()).view.platforms.twitch).toBe('disabled');
  });

  it('does not read the subscription counts for a disabled provider', async () => {
    const providers = {
      findAll: vi.fn().mockResolvedValue([provider(false)]),
    } as unknown as StreamProviderRepository;
    const counts = vi.fn();
    const probe = new GetStreamingProbeUseCase(
      providers,
      { findByProvider: vi.fn() } as unknown as StreamConnectionRepository,
      { countByStatus: counts } as unknown as StreamSubscriptionRepository,
      [
        { platform: 'twitch', desiredSubscriptionCount: 8 },
      ] as unknown as StreamSubscriptionManager[],
    );

    await probe.execute();

    expect(counts).not.toHaveBeenCalled();
  });
});
