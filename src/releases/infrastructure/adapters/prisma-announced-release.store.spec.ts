import { describe, expect, it, vi } from 'vitest';

import { PrismaAnnouncedReleaseStore } from './prisma-announced-release.store';
import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';

interface AnnouncedReleaseDelegateDouble {
  create: ReturnType<typeof vi.fn>;
  deleteMany: ReturnType<typeof vi.fn>;
}

function buildDouble(): {
  prisma: PrismaService;
  announcedRelease: AnnouncedReleaseDelegateDouble;
} {
  const announcedRelease: AnnouncedReleaseDelegateDouble = {
    create: vi.fn().mockResolvedValue({
      id: 'marker-1',
      repository: 'RageHardrack/guilliman',
      tag: 'v0.19.0',
      announcedAt: new Date('2026-12-28T18:00:00.000Z'),
    }),
    deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
  };

  return {
    prisma: { announcedRelease } as unknown as PrismaService,
    announcedRelease,
  };
}

describe('PrismaAnnouncedReleaseStore (S1, S2)', () => {
  it('claims a release by inserting the unique marker row', async () => {
    const { prisma, announcedRelease } = buildDouble();
    const store = new PrismaAnnouncedReleaseStore(prisma);

    await expect(
      store.claim('RageHardrack/guilliman', 'v0.19.0'),
    ).resolves.toBe(true);
    expect(announcedRelease.create).toHaveBeenCalledWith({
      data: {
        repository: 'RageHardrack/guilliman',
        tag: 'v0.19.0',
      },
    });
  });

  it('treats a Prisma P2002 unique violation as already announced', async () => {
    const { prisma, announcedRelease } = buildDouble();
    announcedRelease.create.mockRejectedValue({ code: 'P2002' });
    const store = new PrismaAnnouncedReleaseStore(prisma);

    await expect(
      store.claim('RageHardrack/guilliman', 'v0.19.0'),
    ).resolves.toBe(false);
  });

  it('rethrows unexpected persistence failures', async () => {
    const { prisma, announcedRelease } = buildDouble();
    const failure = new Error('connection lost');
    announcedRelease.create.mockRejectedValue(failure);
    const store = new PrismaAnnouncedReleaseStore(prisma);

    await expect(
      store.claim('RageHardrack/guilliman', 'v0.19.0'),
    ).rejects.toBe(failure);
  });

  it('deletes the marker for the repository and tag', async () => {
    const { prisma, announcedRelease } = buildDouble();
    const store = new PrismaAnnouncedReleaseStore(prisma);

    await store.release('RageHardrack/guilliman', 'v0.19.0');

    expect(announcedRelease.deleteMany).toHaveBeenCalledWith({
      where: {
        repository: 'RageHardrack/guilliman',
        tag: 'v0.19.0',
      },
    });
  });
});
