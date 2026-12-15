import { ConflictException, Injectable } from '@nestjs/common';

import { Prisma } from '@prisma/client';
import { StreamProvider as PrismaStreamProvider } from '@prisma/client';

import { Platform } from '../../../domain/platform';
import { StreamProvider } from '../../../domain/stream-provider';
import { PrismaService } from '../../../../infrastructure/database/prisma/prisma.service';
import {
  CreateStreamProviderData,
  StreamProviderRepository,
  UpdateStreamProviderData,
} from '../../../application/ports/stream-provider.repository.port';

/** Prisma's unique-constraint code, duck-typed so a test double can raise it. */
function isUniqueConstraintViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

/**
 * The provider registry rows (D11, Persistence). Maps every row into the domain
 * entity, so no `@prisma/client` type leaks above this adapter; the ciphertext
 * columns are read here and masked by the response DTO layer.
 */
@Injectable()
export class PrismaStreamProviderRepository implements StreamProviderRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: CreateStreamProviderData): Promise<StreamProvider> {
    try {
      const raw = await this.prisma.streamProvider.create({
        data: {
          platform: data.platform,
          clientId: data.clientId,
          clientSecretCipher: data.clientSecretCipher,
          webhookSecretCipher: data.webhookSecretCipher ?? null,
          keyId: data.keyId,
          scopes: data.scopes === undefined ? [] : [...data.scopes],
          enabled: data.enabled ?? true,
          createdByUserId: data.createdByUserId,
        },
      });

      return this.mapToDomain(raw);
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        throw new ConflictException(
          'A stream provider is already registered for this platform',
        );
      }
      throw error;
    }
  }

  async findById(id: string): Promise<StreamProvider | null> {
    const raw = await this.prisma.streamProvider.findUnique({ where: { id } });

    return raw === null ? null : this.mapToDomain(raw);
  }

  async findByPlatform(platform: Platform): Promise<StreamProvider | null> {
    const raw = await this.prisma.streamProvider.findUnique({
      where: { platform },
    });

    return raw === null ? null : this.mapToDomain(raw);
  }

  async findAll(): Promise<StreamProvider[]> {
    const rows = await this.prisma.streamProvider.findMany({
      orderBy: { createdAt: 'asc' },
    });

    return rows.map((raw) => this.mapToDomain(raw));
  }

  async update(
    platform: Platform,
    data: UpdateStreamProviderData,
  ): Promise<StreamProvider> {
    const payload: Prisma.StreamProviderUpdateInput = {};
    if (data.clientId !== undefined) {
      payload.clientId = data.clientId;
    }
    if (data.clientSecretCipher !== undefined) {
      payload.clientSecretCipher = data.clientSecretCipher;
    }
    if (data.webhookSecretCipher !== undefined) {
      payload.webhookSecretCipher = data.webhookSecretCipher;
    }
    if (data.keyId !== undefined) {
      payload.keyId = data.keyId;
    }
    if (data.scopes !== undefined) {
      payload.scopes = [...data.scopes];
    }
    if (data.enabled !== undefined) {
      payload.enabled = data.enabled;
    }
    const raw = await this.prisma.streamProvider.update({
      where: { platform },
      data: payload,
    });

    return this.mapToDomain(raw);
  }

  async delete(platform: Platform): Promise<boolean> {
    const result = await this.prisma.streamProvider.deleteMany({
      where: { platform },
    });

    return result.count > 0;
  }

  private mapToDomain(raw: PrismaStreamProvider): StreamProvider {
    return new StreamProvider({
      id: raw.id,
      platform: raw.platform,
      clientId: raw.clientId,
      clientSecretCipher: raw.clientSecretCipher,
      webhookSecretCipher: raw.webhookSecretCipher,
      keyId: raw.keyId,
      scopes: raw.scopes,
      enabled: raw.enabled,
      createdByUserId: raw.createdByUserId,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    });
  }
}
