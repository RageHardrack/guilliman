import { NotFoundException } from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { StreamProvider } from '../../domain/stream-provider';
import { StreamConnection } from '../../domain/stream-connection';
import { DeleteStreamProviderUseCase } from './delete-stream-provider.use-case';
import { StreamProviderRepository } from '../ports/stream-provider.repository.port';
import { RevokeStreamConnectionUseCase } from './revoke-stream-connection.use-case';
import { StreamConnectionRepository } from '../ports/stream-connection.repository.port';
import { StreamSubscriptionRepository } from '../ports/stream-subscription.repository.port';
import { ReconcileStreamSubscriptionsUseCase } from './reconcile-stream-subscriptions.use-case';

const provider = new StreamProvider({
  id: 'provider-1',
  platform: 'twitch',
  clientId: 'twitch-client-id-1234',
  clientSecretCipher: 'v1:iv:tag:client',
  createdByUserId: 'admin-1',
});

const buildProviderRepo = (row: StreamProvider | null) =>
  ({
    findById: vi.fn(),
    findByPlatform: vi.fn().mockResolvedValue(row),
    findAll: vi.fn().mockResolvedValue(row === null ? [] : [row]),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn().mockResolvedValue(row !== null),
  }) as unknown as StreamProviderRepository;

const buildSubscriptionRepo = (rows: number) =>
  ({
    findByProvider: vi.fn().mockResolvedValue([]),
    findByExternalId: vi.fn(),
    upsert: vi.fn(),
    markRevoked: vi.fn(),
    markFailed: vi.fn(),
    touchDelivery: vi.fn(),
    deleteByExternalId: vi.fn(),
    deleteByProvider: vi.fn().mockResolvedValue(rows),
    countByStatus: vi.fn(),
  }) as unknown as StreamSubscriptionRepository;

describe('DeleteStreamProviderUseCase (AC 1.4)', () => {
  it('deletes the platform subscriptions, the row, and reports the count', async () => {
    const providers = buildProviderRepo(provider);
    const subscriptions = buildSubscriptionRepo(8);
    const removeAll = vi
      .fn()
      .mockResolvedValue({ status: 'removed', removed: 8 });
    const reconcile = {
      removeAll,
    } as unknown as ReconcileStreamSubscriptionsUseCase;
    const useCase = new DeleteStreamProviderUseCase(
      providers,
      subscriptions,
      reconcile,
    );

    const result = await useCase.execute('twitch');

    expect(result).toEqual({ status: 'deleted', subscriptionsRemoved: 8 });
    expect(removeAll).toHaveBeenCalledWith('twitch');
    expect(providers.delete).toHaveBeenCalledWith('twitch');
  });

  it('still deletes the row when the platform removal is skipped', async () => {
    const providers = buildProviderRepo(provider);
    const subscriptions = buildSubscriptionRepo(0);
    const reconcile = {
      removeAll: vi.fn().mockResolvedValue({
        status: 'skipped',
        reason: 'provider_unavailable',
      }),
    } as unknown as ReconcileStreamSubscriptionsUseCase;
    const useCase = new DeleteStreamProviderUseCase(
      providers,
      subscriptions,
      reconcile,
    );

    const result = await useCase.execute('twitch');

    expect(result).toEqual({ status: 'deleted', subscriptionsRemoved: 0 });
    expect(providers.delete).toHaveBeenCalledWith('twitch');
  });

  it('answers 404 for an unregistered platform and deletes nothing', async () => {
    const providers = buildProviderRepo(null);
    const subscriptions = buildSubscriptionRepo(0);
    const removeAll = vi.fn();
    const useCase = new DeleteStreamProviderUseCase(providers, subscriptions, {
      removeAll,
    } as unknown as ReconcileStreamSubscriptionsUseCase);

    await expect(useCase.execute('twitch')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(removeAll).not.toHaveBeenCalled();
    expect(providers.delete).not.toHaveBeenCalled();
  });

  it('refuses an unknown platform with 400', async () => {
    const useCase = new DeleteStreamProviderUseCase(
      buildProviderRepo(provider),
      buildSubscriptionRepo(0),
      { removeAll: vi.fn() } as unknown as ReconcileStreamSubscriptionsUseCase,
    );

    await expect(useCase.execute('tiktok')).rejects.toThrow();
  });
});

describe('RevokeStreamConnectionUseCase', () => {
  const connection = new StreamConnection({
    id: 'connection-1',
    providerId: 'provider-1',
    externalChannelId: '12345',
    displayName: 'hardrack',
    accessTokenCipher: 'v1:iv:tag:access',
    refreshTokenCipher: 'v1:iv:tag:refresh',
  });

  const buildConnectionRepo = (rows: StreamConnection[]) => {
    const revoke = vi.fn().mockResolvedValue(
      new StreamConnection({
        id: 'connection-1',
        providerId: 'provider-1',
        externalChannelId: '12345',
        displayName: 'hardrack',
        accessTokenCipher: 'revoked',
        state: 'REVOKED',
      }),
    );
    const repository = {
      findById: vi.fn(),
      findByChannel: vi.fn(),
      findByProvider: vi.fn().mockResolvedValue(rows),
      upsert: vi.fn(),
      rotateTokens: vi.fn(),
      markState: vi.fn(),
      revoke,
      deleteById: vi.fn(),
    } as unknown as StreamConnectionRepository;

    return { repository, revoke };
  };

  it('revokes the connection, wipes its tokens and deletes its subscriptions', async () => {
    const { repository, revoke } = buildConnectionRepo([connection]);
    const subscriptions = buildSubscriptionRepo(8);
    const useCase = new RevokeStreamConnectionUseCase(
      buildProviderRepo(provider),
      repository,
      subscriptions,
    );

    const result = await useCase.execute('twitch');

    expect(result).toEqual({ status: 'revoked' });
    expect(revoke).toHaveBeenCalledWith('connection-1');
    expect(subscriptions.deleteByProvider).toHaveBeenCalledWith('provider-1');
  });

  it('answers 404 when there is no connection to revoke', async () => {
    const { repository } = buildConnectionRepo([]);
    const useCase = new RevokeStreamConnectionUseCase(
      buildProviderRepo(provider),
      repository,
      buildSubscriptionRepo(0),
    );

    await expect(useCase.execute('twitch')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('answers 404 for an unregistered platform', async () => {
    const { repository } = buildConnectionRepo([connection]);
    const useCase = new RevokeStreamConnectionUseCase(
      buildProviderRepo(null),
      repository,
      buildSubscriptionRepo(0),
    );

    await expect(useCase.execute('twitch')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
