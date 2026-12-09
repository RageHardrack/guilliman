import { describe, expect, it, vi } from 'vitest';

import { PrismaService } from '../../../../infrastructure/database/prisma/prisma.service';
import { PrismaStreamSubscriptionRepository } from './prisma-stream-subscription.repository';

const row = {
  id: 'row-1',
  providerId: 'provider-1',
  connectionId: 'connection-1',
  externalSubscriptionId: 'tw-sub-1',
  eventType: 'channel.chat.message',
  version: '1',
  status: 'ENABLED',
  callbackUrl: 'https://api.example.test/api/v1/webhooks/twitch',
  lastDeliveryAt: null,
  revokedAt: null,
  lastError: null,
  createdAt: new Date('2026-12-09T23:00:00.000Z'),
  updatedAt: new Date('2026-12-09T23:00:00.000Z'),
};

interface DelegateDouble {
  findMany: ReturnType<typeof vi.fn>;
  findUnique: ReturnType<typeof vi.fn>;
  upsert: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  updateMany: ReturnType<typeof vi.fn>;
  deleteMany: ReturnType<typeof vi.fn>;
  count: ReturnType<typeof vi.fn>;
  groupBy: ReturnType<typeof vi.fn>;
}

const buildDouble = (): {
  prisma: PrismaService;
  streamSubscription: DelegateDouble;
} => {
  const streamSubscription: DelegateDouble = {
    findMany: vi.fn().mockResolvedValue([row]),
    findUnique: vi.fn().mockResolvedValue(row),
    upsert: vi.fn().mockResolvedValue(row),
    update: vi.fn().mockResolvedValue(row),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    count: vi.fn().mockResolvedValue(0),
    groupBy: vi.fn().mockResolvedValue([
      { status: 'ENABLED', _count: { _all: 3 } },
      { status: 'FAILED', _count: { _all: 1 } },
    ]),
  };

  return {
    prisma: { streamSubscription } as unknown as PrismaService,
    streamSubscription,
  };
};

describe('PrismaStreamSubscriptionRepository (the desired-vs-actual ledger)', () => {
  it('maps a row into the domain entity', async () => {
    const { prisma } = buildDouble();
    const repository = new PrismaStreamSubscriptionRepository(prisma);

    const subscription = await repository.findByExternalId('tw-sub-1');

    expect(subscription?.externalSubscriptionId).toBe('tw-sub-1');
    expect(subscription?.status).toBe('ENABLED');
    expect(subscription?.toJSON()).toEqual({
      externalSubscriptionId: 'tw-sub-1',
      eventType: 'channel.chat.message',
      version: '1',
      status: 'ENABLED',
      callbackUrl: 'https://api.example.test/api/v1/webhooks/twitch',
      lastDeliveryAt: null,
      lastError: null,
    });
  });

  it('lists the subscriptions of one provider', async () => {
    const { prisma, streamSubscription } = buildDouble();
    const repository = new PrismaStreamSubscriptionRepository(prisma);

    const rows = await repository.findByProvider('provider-1');

    expect(rows).toHaveLength(1);
    expect(streamSubscription.findMany).toHaveBeenCalledWith({
      where: { providerId: 'provider-1' },
      orderBy: { createdAt: 'asc' },
    });
  });

  it('upserts by the platform subscription id', async () => {
    const { prisma, streamSubscription } = buildDouble();
    const repository = new PrismaStreamSubscriptionRepository(prisma);

    await repository.upsert({
      providerId: 'provider-1',
      connectionId: 'connection-1',
      externalSubscriptionId: 'tw-sub-1',
      eventType: 'channel.chat.message',
      version: '1',
      status: 'ENABLED',
      callbackUrl: 'https://api.example.test/api/v1/webhooks/twitch',
    });

    const args = streamSubscription.upsert.mock.calls[0][0] as {
      where: Record<string, unknown>;
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    };
    expect(args.where).toEqual({ externalSubscriptionId: 'tw-sub-1' });
    expect(args.create).toMatchObject({
      providerId: 'provider-1',
      connectionId: 'connection-1',
      eventType: 'channel.chat.message',
      version: '1',
      status: 'ENABLED',
    });
    expect(args.update).toMatchObject({ status: 'ENABLED' });
  });

  it('defaults the optional columns when a row is created without them', async () => {
    const { prisma, streamSubscription } = buildDouble();
    const repository = new PrismaStreamSubscriptionRepository(prisma);

    await repository.upsert({
      providerId: 'provider-1',
      externalSubscriptionId: 'tw-sub-1',
      eventType: 'channel.cheer',
    });

    const args = streamSubscription.upsert.mock.calls[0][0] as {
      create: Record<string, unknown>;
    };
    expect(args.create).toMatchObject({
      connectionId: null,
      version: null,
      status: 'PENDING',
      callbackUrl: null,
    });
  });

  it('answers null for an unknown platform subscription id', async () => {
    const { prisma, streamSubscription } = buildDouble();
    streamSubscription.findUnique.mockResolvedValue(null);
    const repository = new PrismaStreamSubscriptionRepository(prisma);

    await expect(repository.findByExternalId('tw-missing')).resolves.toBeNull();
  });

  it('marks a subscription revoked with the instant', async () => {
    const { prisma, streamSubscription } = buildDouble();
    const repository = new PrismaStreamSubscriptionRepository(prisma);
    const now = new Date('2026-12-09T23:30:00.000Z');

    await expect(repository.markRevoked('tw-sub-1', now)).resolves.toBe(true);
    expect(streamSubscription.updateMany).toHaveBeenCalledWith({
      where: { externalSubscriptionId: 'tw-sub-1' },
      data: { status: 'REVOKED', revokedAt: now },
    });
  });

  it('marks a subscription failed with its reason', async () => {
    const { prisma, streamSubscription } = buildDouble();
    const repository = new PrismaStreamSubscriptionRepository(prisma);

    await repository.markFailed('tw-sub-1', 'helix_400');

    expect(streamSubscription.updateMany).toHaveBeenCalledWith({
      where: { externalSubscriptionId: 'tw-sub-1' },
      data: { status: 'FAILED', lastError: 'helix_400' },
    });
  });

  it('records the last delivery instant', async () => {
    const { prisma, streamSubscription } = buildDouble();
    const repository = new PrismaStreamSubscriptionRepository(prisma);
    const now = new Date('2026-12-09T23:31:00.000Z');

    await repository.touchDelivery('tw-sub-1', now);

    expect(streamSubscription.updateMany).toHaveBeenCalledWith({
      where: { externalSubscriptionId: 'tw-sub-1' },
      data: { lastDeliveryAt: now },
    });
  });

  it('deletes one row or every row of a provider', async () => {
    const { prisma, streamSubscription } = buildDouble();
    const repository = new PrismaStreamSubscriptionRepository(prisma);

    await expect(repository.deleteByExternalId('tw-sub-1')).resolves.toBe(true);
    expect(streamSubscription.deleteMany).toHaveBeenCalledWith({
      where: { externalSubscriptionId: 'tw-sub-1' },
    });

    streamSubscription.deleteMany.mockResolvedValue({ count: 8 });

    await expect(repository.deleteByProvider('provider-1')).resolves.toBe(8);
    expect(streamSubscription.deleteMany).toHaveBeenCalledWith({
      where: { providerId: 'provider-1' },
    });
  });

  it('ignores a status the domain does not model', async () => {
    const { prisma, streamSubscription } = buildDouble();
    streamSubscription.groupBy.mockResolvedValue([
      { status: 'SOMETHING_NEW', _count: { _all: 2 } },
      { status: 'REVOKED', _count: { _all: 1 } },
    ]);
    const repository = new PrismaStreamSubscriptionRepository(prisma);

    await expect(repository.countByStatus('provider-1')).resolves.toEqual({
      enabled: 0,
      pending: 0,
      revoked: 1,
      failed: 0,
    });
  });

  it('counts zero when the provider has no subscriptions', async () => {
    const { prisma, streamSubscription } = buildDouble();
    streamSubscription.groupBy.mockResolvedValue([]);
    const repository = new PrismaStreamSubscriptionRepository(prisma);

    await expect(repository.countByStatus('provider-1')).resolves.toEqual({
      enabled: 0,
      pending: 0,
      revoked: 0,
      failed: 0,
    });
  });

  it('counts the statuses `/streaming/status` reports', async () => {
    const { prisma } = buildDouble();
    const repository = new PrismaStreamSubscriptionRepository(prisma);

    await expect(repository.countByStatus('provider-1')).resolves.toEqual({
      enabled: 3,
      pending: 0,
      revoked: 0,
      failed: 1,
    });
  });
});
