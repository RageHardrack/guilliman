import { ConflictException } from '@nestjs/common';

import { describe, expect, it, vi } from 'vitest';

import { PrismaStreamProviderRepository } from './prisma-stream-provider.repository';
import { PrismaService } from '../../../../infrastructure/database/prisma/prisma.service';

const row = {
  id: 'provider-1',
  platform: 'twitch',
  clientId: 'abcdefghijkl',
  clientSecretCipher: 'v1:iv:tag:client-secret',
  webhookSecretCipher: 'v1:iv:tag:webhook-secret',
  keyId: 'v1',
  scopes: ['user:read:chat'],
  enabled: true,
  createdByUserId: 'admin-1',
  createdAt: new Date('2026-12-09T23:00:00.000Z'),
  updatedAt: new Date('2026-12-09T23:00:00.000Z'),
};

interface StreamProviderDelegateDouble {
  create: ReturnType<typeof vi.fn>;
  findUnique: ReturnType<typeof vi.fn>;
  findMany: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  deleteMany: ReturnType<typeof vi.fn>;
}

const buildDouble = (): {
  prisma: PrismaService;
  streamProvider: StreamProviderDelegateDouble;
} => {
  const streamProvider: StreamProviderDelegateDouble = {
    create: vi.fn().mockResolvedValue(row),
    findUnique: vi.fn().mockResolvedValue(row),
    findMany: vi.fn().mockResolvedValue([row]),
    update: vi.fn().mockResolvedValue(row),
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
  };

  return {
    prisma: { streamProvider } as unknown as PrismaService,
    streamProvider,
  };
};

const createData = {
  platform: 'twitch' as const,
  clientId: 'abcdefghijkl',
  clientSecretCipher: 'v1:iv:tag:client-secret',
  webhookSecretCipher: 'v1:iv:tag:webhook-secret',
  keyId: 'v1',
  scopes: ['user:read:chat'],
  enabled: true,
  createdByUserId: 'admin-1',
};

describe('PrismaStreamProviderRepository (D11: rows, not env)', () => {
  it('maps a created row into the domain entity', async () => {
    const { prisma } = buildDouble();
    const repository = new PrismaStreamProviderRepository(prisma);

    const provider = await repository.create(createData);

    expect(provider.id).toBe('provider-1');
    expect(provider.platform).toBe('twitch');
    expect(provider.clientId).toBe('abcdefghijkl');
    expect(provider.clientSecretCipher).toBe('v1:iv:tag:client-secret');
    expect(provider.toMaskedJSON().clientIdMasked).toBe('abcd…ijkl');
    expect(provider.toMaskedJSON()).not.toHaveProperty('clientSecretCipher');
  });

  it('writes every column the registry owns', async () => {
    const { prisma, streamProvider } = buildDouble();
    const repository = new PrismaStreamProviderRepository(prisma);

    await repository.create(createData);

    expect(streamProvider.create).toHaveBeenCalledWith({
      data: {
        platform: 'twitch',
        clientId: 'abcdefghijkl',
        clientSecretCipher: 'v1:iv:tag:client-secret',
        webhookSecretCipher: 'v1:iv:tag:webhook-secret',
        keyId: 'v1',
        scopes: ['user:read:chat'],
        enabled: true,
        createdByUserId: 'admin-1',
      },
    });
  });

  it('answers a conflict when the platform is already registered', async () => {
    const { prisma, streamProvider } = buildDouble();
    streamProvider.create.mockRejectedValue({ code: 'P2002' });
    const repository = new PrismaStreamProviderRepository(prisma);

    await expect(repository.create(createData)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('rethrows an unexpected Prisma failure untouched', async () => {
    const { prisma, streamProvider } = buildDouble();
    const failure = new Error('connection lost');
    streamProvider.create.mockRejectedValue(failure);
    const repository = new PrismaStreamProviderRepository(prisma);

    await expect(repository.create(createData)).rejects.toBe(failure);
  });

  it('finds a provider by id, or null', async () => {
    const { prisma, streamProvider } = buildDouble();
    const repository = new PrismaStreamProviderRepository(prisma);

    await expect(repository.findById('provider-1')).resolves.toMatchObject({
      id: 'provider-1',
    });
    expect(streamProvider.findUnique).toHaveBeenCalledWith({
      where: { id: 'provider-1' },
    });

    streamProvider.findUnique.mockResolvedValue(null);

    await expect(repository.findById('nope')).resolves.toBeNull();
  });

  it('finds a provider by platform, or null', async () => {
    const { prisma, streamProvider } = buildDouble();
    const repository = new PrismaStreamProviderRepository(prisma);

    await expect(repository.findByPlatform('twitch')).resolves.toBeInstanceOf(
      Object,
    );
    expect(streamProvider.findUnique).toHaveBeenCalledWith({
      where: { platform: 'twitch' },
    });

    streamProvider.findUnique.mockResolvedValue(null);

    await expect(repository.findByPlatform('kick')).resolves.toBeNull();
  });

  it('lists providers in registration order', async () => {
    const { prisma, streamProvider } = buildDouble();
    const repository = new PrismaStreamProviderRepository(prisma);

    const providers = await repository.findAll();

    expect(providers).toHaveLength(1);
    expect(providers[0].platform).toBe('twitch');
    expect(streamProvider.findMany).toHaveBeenCalledWith({
      orderBy: { createdAt: 'asc' },
    });
  });

  it('updates only the fields it was given', async () => {
    const { prisma, streamProvider } = buildDouble();
    const repository = new PrismaStreamProviderRepository(prisma);

    await repository.update('twitch', {
      clientSecretCipher: 'v1:iv:tag:rotated',
      keyId: 'v1',
      enabled: false,
    });

    expect(streamProvider.update).toHaveBeenCalledWith({
      where: { platform: 'twitch' },
      data: {
        clientSecretCipher: 'v1:iv:tag:rotated',
        keyId: 'v1',
        enabled: false,
      },
    });
  });

  it('sends every field it is given, and nothing it is not', async () => {
    const { prisma, streamProvider } = buildDouble();
    const repository = new PrismaStreamProviderRepository(prisma);

    await repository.update('twitch', {
      clientId: 'rotated-client-id',
      clientSecretCipher: 'v1:iv:tag:rotated',
      webhookSecretCipher: null,
      keyId: 'v1',
      scopes: ['bits:read'],
      enabled: true,
    });

    expect(streamProvider.update).toHaveBeenCalledWith({
      where: { platform: 'twitch' },
      data: {
        clientId: 'rotated-client-id',
        clientSecretCipher: 'v1:iv:tag:rotated',
        webhookSecretCipher: null,
        keyId: 'v1',
        scopes: ['bits:read'],
        enabled: true,
      },
    });
  });

  it('answers whether the row existed when deleting', async () => {
    const { prisma, streamProvider } = buildDouble();
    const repository = new PrismaStreamProviderRepository(prisma);

    await expect(repository.delete('twitch')).resolves.toBe(true);

    streamProvider.deleteMany.mockResolvedValue({ count: 0 });

    await expect(repository.delete('twitch')).resolves.toBe(false);
  });
});
