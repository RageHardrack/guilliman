import { describe, expect, it, vi } from 'vitest';

import { PrismaService } from '../../../../infrastructure/database/prisma/prisma.service';
import { PrismaOverlayFeedTokenRepository } from './prisma-overlay-feed-token.repository';

const row = {
  id: 'token-1',
  name: 'OBS main',
  tokenHash: 'a'.repeat(64),
  createdAt: new Date('2026-12-09T23:00:00.000Z'),
  lastUsedAt: null,
  revokedAt: null,
};

const buildDouble = () => {
  const overlayFeedToken = {
    create: vi.fn().mockResolvedValue(row),
    findUnique: vi.fn().mockResolvedValue(row),
    findMany: vi.fn().mockResolvedValue([row]),
    updateMany: vi.fn().mockResolvedValue({ count: 1 }),
  };

  return {
    overlayFeedToken,
    prisma: { overlayFeedToken } as unknown as PrismaService,
  };
};

describe('PrismaOverlayFeedTokenRepository (D6)', () => {
  it('stores one hashed token', async () => {
    const { prisma, overlayFeedToken } = buildDouble();
    const repository = new PrismaOverlayFeedTokenRepository(prisma);

    const created = await repository.create({
      name: 'OBS main',
      tokenHash: 'a'.repeat(64),
    });

    expect(overlayFeedToken.create).toHaveBeenCalledWith({
      data: { name: 'OBS main', tokenHash: 'a'.repeat(64) },
    });
    expect(created.id).toBe('token-1');
  });

  it('finds an active token by hash and refuses a revoked one', async () => {
    const { prisma, overlayFeedToken } = buildDouble();
    const repository = new PrismaOverlayFeedTokenRepository(prisma);

    await expect(
      repository.findActiveByHash('a'.repeat(64)),
    ).resolves.toMatchObject({
      id: 'token-1',
    });
    expect(overlayFeedToken.findUnique).toHaveBeenCalledWith({
      where: { tokenHash: 'a'.repeat(64) },
    });

    overlayFeedToken.findUnique.mockResolvedValue({
      ...row,
      revokedAt: new Date('2026-12-09T23:10:00.000Z'),
    });
    await expect(
      repository.findActiveByHash('a'.repeat(64)),
    ).resolves.toBeNull();

    overlayFeedToken.findUnique.mockResolvedValue(null);
    await expect(
      repository.findActiveByHash('a'.repeat(64)),
    ).resolves.toBeNull();
  });

  it('lists tokens in creation order', async () => {
    const { prisma, overlayFeedToken } = buildDouble();
    const repository = new PrismaOverlayFeedTokenRepository(prisma);

    const rows = await repository.list();

    expect(rows).toHaveLength(1);
    expect(overlayFeedToken.findMany).toHaveBeenCalledWith({
      orderBy: { createdAt: 'asc' },
    });
  });

  it('records the last use and revokes', async () => {
    const { prisma, overlayFeedToken } = buildDouble();
    const repository = new PrismaOverlayFeedTokenRepository(prisma);
    const now = new Date('2026-12-09T23:10:00.000Z');

    await repository.touchLastUsed('token-1', now);
    expect(overlayFeedToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'token-1', revokedAt: null },
      data: { lastUsedAt: now },
    });

    await expect(repository.revoke('token-1', now)).resolves.toBe(true);
    expect(overlayFeedToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'token-1', revokedAt: null },
      data: { revokedAt: now },
    });

    overlayFeedToken.updateMany.mockResolvedValue({ count: 0 });
    await expect(repository.revoke('nope', now)).resolves.toBe(false);
  });
});
