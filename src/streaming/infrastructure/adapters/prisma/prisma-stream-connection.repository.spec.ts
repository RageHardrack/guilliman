import { describe, expect, it, vi } from 'vitest';

import { PrismaStreamConnectionRepository } from './prisma-stream-connection.repository';
import { PrismaService } from '../../../../infrastructure/database/prisma/prisma.service';

const row = {
  id: 'connection-1',
  providerId: 'provider-1',
  externalChannelId: '4242',
  displayName: 'hardrack',
  accessTokenCipher: 'v1:iv:tag:access',
  refreshTokenCipher: 'v1:iv:tag:refresh',
  codeVerifierCipher: null,
  scopes: ['user:read:chat'],
  expiresAt: new Date('2026-12-09T23:00:00.000Z'),
  refreshExpiresAt: null,
  state: 'ACTIVE',
  lastRefreshedAt: null,
  lastError: null,
  createdAt: new Date('2026-12-09T22:00:00.000Z'),
  updatedAt: new Date('2026-12-09T22:00:00.000Z'),
};

interface StreamConnectionDelegateDouble {
  findUnique: ReturnType<typeof vi.fn>;
  findMany: ReturnType<typeof vi.fn>;
  upsert: ReturnType<typeof vi.fn>;
  updateMany: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  deleteMany: ReturnType<typeof vi.fn>;
}

const buildDouble = (): {
  prisma: PrismaService;
  streamConnection: StreamConnectionDelegateDouble;
} => {
  const streamConnection: StreamConnectionDelegateDouble = {
    findUnique: vi.fn().mockResolvedValue(row),
    findMany: vi.fn().mockResolvedValue([row]),
    upsert: vi.fn().mockResolvedValue(row),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    update: vi.fn().mockResolvedValue(row),
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
  };

  return {
    prisma: { streamConnection } as unknown as PrismaService,
    streamConnection,
  };
};

const saveData = {
  providerId: 'provider-1',
  externalChannelId: '4242',
  displayName: 'hardrack',
  accessTokenCipher: 'v1:iv:tag:access',
  refreshTokenCipher: 'v1:iv:tag:refresh',
  scopes: ['user:read:chat'],
  expiresAt: new Date('2026-12-09T23:00:00.000Z'),
  state: 'ACTIVE' as const,
  lastError: null,
};

describe('PrismaStreamConnectionRepository (Persistence: StreamConnection)', () => {
  it('maps a row into the domain entity without leaking a token', async () => {
    const { prisma } = buildDouble();
    const repository = new PrismaStreamConnectionRepository(prisma);

    const connection = await repository.findById('connection-1');

    expect(connection?.id).toBe('connection-1');
    expect(connection?.externalChannelId).toBe('4242');
    expect(connection?.state).toBe('ACTIVE');
    expect(connection?.toMaskedJSON()).not.toHaveProperty('accessTokenCipher');
    expect(JSON.stringify(connection?.toMaskedJSON())).not.toContain('v1:iv');
  });

  it('reads a connection by its (providerId, externalChannelId) identity', async () => {
    const { prisma, streamConnection } = buildDouble();
    const repository = new PrismaStreamConnectionRepository(prisma);

    await repository.findByChannel('provider-1', '4242');

    expect(streamConnection.findUnique).toHaveBeenCalledWith({
      where: {
        providerId_externalChannelId: {
          providerId: 'provider-1',
          externalChannelId: '4242',
        },
      },
    });
  });

  it('answers null when the connection does not exist', async () => {
    const { prisma, streamConnection } = buildDouble();
    streamConnection.findUnique.mockResolvedValue(null);
    const repository = new PrismaStreamConnectionRepository(prisma);

    await expect(repository.findById('nope')).resolves.toBeNull();
  });

  it('lists the connections of one provider in creation order', async () => {
    const { prisma, streamConnection } = buildDouble();
    const repository = new PrismaStreamConnectionRepository(prisma);

    const rows = await repository.findByProvider('provider-1');

    expect(rows).toHaveLength(1);
    expect(streamConnection.findMany).toHaveBeenCalledWith({
      where: { providerId: 'provider-1' },
      orderBy: { createdAt: 'asc' },
    });
  });

  it('upserts one row per (providerId, externalChannelId)', async () => {
    const { prisma, streamConnection } = buildDouble();
    const repository = new PrismaStreamConnectionRepository(prisma);

    await repository.upsert(saveData);

    expect(streamConnection.upsert).toHaveBeenCalledWith({
      where: {
        providerId_externalChannelId: {
          providerId: 'provider-1',
          externalChannelId: '4242',
        },
      },
      create: {
        providerId: 'provider-1',
        externalChannelId: '4242',
        displayName: 'hardrack',
        accessTokenCipher: 'v1:iv:tag:access',
        refreshTokenCipher: 'v1:iv:tag:refresh',
        codeVerifierCipher: null,
        scopes: ['user:read:chat'],
        expiresAt: new Date('2026-12-09T23:00:00.000Z'),
        refreshExpiresAt: null,
        state: 'ACTIVE',
        lastError: null,
      },
      update: {
        displayName: 'hardrack',
        accessTokenCipher: 'v1:iv:tag:access',
        refreshTokenCipher: 'v1:iv:tag:refresh',
        codeVerifierCipher: null,
        scopes: ['user:read:chat'],
        expiresAt: new Date('2026-12-09T23:00:00.000Z'),
        refreshExpiresAt: null,
        state: 'ACTIVE',
        lastError: null,
      },
    });
  });

  it('rotates tokens atomically on the expected previous ciphertext', async () => {
    const { prisma, streamConnection } = buildDouble();
    const repository = new PrismaStreamConnectionRepository(prisma);

    const rotated = await repository.rotateTokens({
      id: 'connection-1',
      previousRefreshTokenCipher: 'v1:iv:tag:refresh',
      accessTokenCipher: 'v1:iv:tag:access2',
      refreshTokenCipher: 'v1:iv:tag:refresh2',
      expiresAt: new Date('2026-12-10T03:00:00.000Z'),
      refreshExpiresAt: null,
    });

    expect(rotated).toBe(true);
    const args = streamConnection.updateMany.mock.calls[0][0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    expect(args.where).toMatchObject({
      id: 'connection-1',
      refreshTokenCipher: 'v1:iv:tag:refresh',
    });
    expect(args.data).toMatchObject({
      accessTokenCipher: 'v1:iv:tag:access2',
      refreshTokenCipher: 'v1:iv:tag:refresh2',
      state: 'ACTIVE',
      lastError: null,
    });
    expect(args.data.lastRefreshedAt).toBeInstanceOf(Date);
  });

  it('answers false when another refresh already rotated the row', async () => {
    const { prisma, streamConnection } = buildDouble();
    streamConnection.updateMany.mockResolvedValue({ count: 0 });
    const repository = new PrismaStreamConnectionRepository(prisma);

    await expect(
      repository.rotateTokens({
        id: 'connection-1',
        previousRefreshTokenCipher: 'v1:iv:tag:refresh',
        accessTokenCipher: 'v1:iv:tag:access2',
        refreshTokenCipher: 'v1:iv:tag:refresh2',
        expiresAt: null,
        refreshExpiresAt: null,
      }),
    ).resolves.toBe(false);
  });

  it('persists a degraded state with its reason', async () => {
    const { prisma, streamConnection } = buildDouble();
    const repository = new PrismaStreamConnectionRepository(prisma);

    await repository.markState('connection-1', 'DEGRADED', 'invalid_grant');

    expect(streamConnection.update).toHaveBeenCalledWith({
      where: { id: 'connection-1' },
      data: { state: 'DEGRADED', lastError: 'invalid_grant' },
    });
  });

  it('answers whether the row existed when deleting', async () => {
    const { prisma, streamConnection } = buildDouble();
    const repository = new PrismaStreamConnectionRepository(prisma);

    await expect(repository.deleteById('connection-1')).resolves.toBe(true);

    streamConnection.deleteMany.mockResolvedValue({ count: 0 });

    await expect(repository.deleteById('connection-1')).resolves.toBe(false);
  });
});
