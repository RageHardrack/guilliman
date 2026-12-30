import { Injectable } from '@nestjs/common';

import { PrismaService } from '../../../infrastructure/database/prisma/prisma.service';
import { AnnouncedReleaseStore } from '../../application/ports/announced-release.store.port';

/** Prisma's unique-constraint code, duck-typed so a test double can raise it. */
function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/** S1: Prisma adapter over the `announced_releases` table. */
@Injectable()
export class PrismaAnnouncedReleaseStore extends AnnouncedReleaseStore {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async claim(repository: string, tag: string): Promise<boolean> {
    try {
      await this.prisma.announcedRelease.create({
        data: { repository, tag },
      });
      return true;
    } catch (error: unknown) {
      if (isUniqueConstraintViolation(error)) {
        return false;
      }
      throw error;
    }
  }

  async release(repository: string, tag: string): Promise<void> {
    await this.prisma.announcedRelease.deleteMany({
      where: { repository, tag },
    });
  }
}
