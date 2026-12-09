import { Injectable } from '@nestjs/common';

import { StreamSubscription as PrismaStreamSubscription } from '@prisma/client';

import { StreamSubscription } from '../../../domain/stream-subscription';
import { SubscriptionState } from '../../../application/ports/stream-source.port';
import { PrismaService } from '../../../../infrastructure/database/prisma/prisma.service';
import {
  StreamSubscriptionRepository,
  UpsertStreamSubscriptionData,
} from '../../../application/ports/stream-subscription.repository.port';

/**
 * The `stream_subscriptions` ledger (Persistence): a mirror of the platform's
 * own subscription objects, used by `reconcile()` to diff and by
 * `/streaming/status` to report per-event health without a network read.
 */
@Injectable()
export class PrismaStreamSubscriptionRepository implements StreamSubscriptionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findByProvider(providerId: string): Promise<StreamSubscription[]> {
    const rows = await this.prisma.streamSubscription.findMany({
      where: { providerId },
      orderBy: { createdAt: 'asc' },
    });

    return rows.map((raw) => this.mapToDomain(raw));
  }

  async findByExternalId(
    externalSubscriptionId: string,
  ): Promise<StreamSubscription | null> {
    const raw = await this.prisma.streamSubscription.findUnique({
      where: { externalSubscriptionId },
    });

    return raw === null ? null : this.mapToDomain(raw);
  }

  async upsert(
    data: UpsertStreamSubscriptionData,
  ): Promise<StreamSubscription> {
    const shared = {
      eventType: data.eventType,
      version: data.version ?? null,
      status: data.status ?? 'PENDING',
      callbackUrl: data.callbackUrl ?? null,
    };
    const raw = await this.prisma.streamSubscription.upsert({
      where: { externalSubscriptionId: data.externalSubscriptionId },
      create: {
        providerId: data.providerId,
        connectionId: data.connectionId ?? null,
        externalSubscriptionId: data.externalSubscriptionId,
        ...shared,
      },
      update: shared,
    });

    return this.mapToDomain(raw);
  }

  async markRevoked(
    externalSubscriptionId: string,
    now: Date,
  ): Promise<boolean> {
    const result = await this.prisma.streamSubscription.updateMany({
      where: { externalSubscriptionId },
      data: { status: 'REVOKED', revokedAt: now },
    });

    return result.count > 0;
  }

  async markFailed(
    externalSubscriptionId: string,
    reason: string,
  ): Promise<boolean> {
    const result = await this.prisma.streamSubscription.updateMany({
      where: { externalSubscriptionId },
      data: { status: 'FAILED', lastError: reason },
    });

    return result.count > 0;
  }

  async touchDelivery(
    externalSubscriptionId: string,
    now: Date,
  ): Promise<void> {
    await this.prisma.streamSubscription.updateMany({
      where: { externalSubscriptionId },
      data: { lastDeliveryAt: now },
    });
  }

  async deleteByExternalId(externalSubscriptionId: string): Promise<boolean> {
    const result = await this.prisma.streamSubscription.deleteMany({
      where: { externalSubscriptionId },
    });

    return result.count > 0;
  }

  async deleteByProvider(providerId: string): Promise<number> {
    const result = await this.prisma.streamSubscription.deleteMany({
      where: { providerId },
    });

    return result.count;
  }

  async countByStatus(providerId: string): Promise<SubscriptionState> {
    const grouped = await this.prisma.streamSubscription.groupBy({
      by: ['status'],
      where: { providerId },
      _count: { _all: true },
    });
    const counts = { enabled: 0, pending: 0, revoked: 0, failed: 0 };
    const state: Record<string, keyof typeof counts> = {
      ENABLED: 'enabled',
      PENDING: 'pending',
      REVOKED: 'revoked',
      FAILED: 'failed',
    };

    for (const group of grouped) {
      const key = state[group.status];
      if (key !== undefined) {
        counts[key] = group._count._all;
      }
    }

    return counts;
  }

  private mapToDomain(raw: PrismaStreamSubscription): StreamSubscription {
    return new StreamSubscription({
      id: raw.id,
      providerId: raw.providerId,
      connectionId: raw.connectionId,
      externalSubscriptionId: raw.externalSubscriptionId,
      eventType: raw.eventType,
      version: raw.version,
      status: raw.status,
      callbackUrl: raw.callbackUrl,
      lastDeliveryAt: raw.lastDeliveryAt,
      revokedAt: raw.revokedAt,
      lastError: raw.lastError,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    });
  }
}
