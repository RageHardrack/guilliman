import { Injectable } from '@nestjs/common';

import { OverlayFeedToken as PrismaOverlayFeedToken } from '@prisma/client';

import { PrismaService } from '../../../../infrastructure/database/prisma/prisma.service';
import {
  CreateOverlayFeedTokenData,
  OverlayFeedTokenRecord,
  OverlayFeedTokenRepository,
} from '../../../application/ports/overlay-feed-token.repository.port';

/**
 * The `overlay_feed_tokens` rows (Persistence): only the sha256 digest of a
 * token is stored, and a revoked row never resolves again.
 */
@Injectable()
export class PrismaOverlayFeedTokenRepository implements OverlayFeedTokenRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    data: CreateOverlayFeedTokenData,
  ): Promise<OverlayFeedTokenRecord> {
    const raw = await this.prisma.overlayFeedToken.create({
      data: { name: data.name, tokenHash: data.tokenHash },
    });

    return this.mapToDomain(raw);
  }

  async findActiveByHash(
    tokenHash: string,
  ): Promise<OverlayFeedTokenRecord | null> {
    const raw = await this.prisma.overlayFeedToken.findUnique({
      where: { tokenHash },
    });
    if (raw === null || raw.revokedAt !== null) {
      return null;
    }

    return this.mapToDomain(raw);
  }

  async list(): Promise<OverlayFeedTokenRecord[]> {
    const rows = await this.prisma.overlayFeedToken.findMany({
      orderBy: { createdAt: 'asc' },
    });

    return rows.map((raw) => this.mapToDomain(raw));
  }

  async touchLastUsed(id: string, now: Date): Promise<void> {
    await this.prisma.overlayFeedToken.updateMany({
      where: { id, revokedAt: null },
      data: { lastUsedAt: now },
    });
  }

  async revoke(id: string, now: Date): Promise<boolean> {
    const result = await this.prisma.overlayFeedToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: now },
    });

    return result.count > 0;
  }

  private mapToDomain(raw: PrismaOverlayFeedToken): OverlayFeedTokenRecord {
    return {
      id: raw.id,
      name: raw.name,
      tokenHash: raw.tokenHash,
      createdAt: raw.createdAt,
      lastUsedAt: raw.lastUsedAt,
      revokedAt: raw.revokedAt,
    };
  }
}
