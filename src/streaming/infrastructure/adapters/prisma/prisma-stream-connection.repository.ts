import { Injectable } from '@nestjs/common';

import { Prisma } from '@prisma/client';
import { StreamConnection as PrismaStreamConnection } from '@prisma/client';

import { StreamConnection } from '../../../domain/stream-connection';
import { PrismaService } from '../../../../infrastructure/database/prisma/prisma.service';
import {
  RotateStreamTokensData,
  SaveStreamConnectionData,
  StreamConnectionRepository,
} from '../../../application/ports/stream-connection.repository.port';

/**
 * The `stream_connections` rows (Persistence): one per
 * `(providerId, externalChannelId)`, token ciphertexts plus their lifecycle.
 *
 * `rotateTokens` is the atomic rotation of the spec: `updateMany` filtered by
 * the refresh ciphertext the caller expects to replace, and the row count is the
 * answer. Two concurrent refreshes cannot both write.
 */
@Injectable()
export class PrismaStreamConnectionRepository implements StreamConnectionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findById(id: string): Promise<StreamConnection | null> {
    const raw = await this.prisma.streamConnection.findUnique({
      where: { id },
    });

    return raw === null ? null : this.mapToDomain(raw);
  }

  async findByChannel(
    providerId: string,
    externalChannelId: string,
  ): Promise<StreamConnection | null> {
    const raw = await this.prisma.streamConnection.findUnique({
      where: {
        providerId_externalChannelId: { providerId, externalChannelId },
      },
    });

    return raw === null ? null : this.mapToDomain(raw);
  }

  async findByProvider(providerId: string): Promise<StreamConnection[]> {
    const rows = await this.prisma.streamConnection.findMany({
      where: { providerId },
      orderBy: { createdAt: 'asc' },
    });

    return rows.map((raw) => this.mapToDomain(raw));
  }

  async upsert(data: SaveStreamConnectionData): Promise<StreamConnection> {
    const shared = {
      displayName: data.displayName,
      accessTokenCipher: data.accessTokenCipher,
      refreshTokenCipher: data.refreshTokenCipher ?? null,
      codeVerifierCipher: data.codeVerifierCipher ?? null,
      scopes: data.scopes === undefined ? [] : [...data.scopes],
      expiresAt: data.expiresAt ?? null,
      refreshExpiresAt: data.refreshExpiresAt ?? null,
      state: data.state ?? 'ACTIVE',
      lastError: data.lastError ?? null,
    };
    const raw = await this.prisma.streamConnection.upsert({
      where: {
        providerId_externalChannelId: {
          providerId: data.providerId,
          externalChannelId: data.externalChannelId,
        },
      },
      create: {
        providerId: data.providerId,
        externalChannelId: data.externalChannelId,
        ...shared,
      },
      update: shared,
    });

    return this.mapToDomain(raw);
  }

  async rotateTokens(data: RotateStreamTokensData): Promise<boolean> {
    const result = await this.prisma.streamConnection.updateMany({
      where: {
        id: data.id,
        refreshTokenCipher: data.previousRefreshTokenCipher,
      },
      data: {
        accessTokenCipher: data.accessTokenCipher,
        refreshTokenCipher: data.refreshTokenCipher,
        expiresAt: data.expiresAt,
        refreshExpiresAt: data.refreshExpiresAt,
        state: 'ACTIVE',
        lastError: null,
        lastRefreshedAt: new Date(),
      } satisfies Prisma.StreamConnectionUpdateManyMutationInput,
    });

    return result.count > 0;
  }

  async markState(
    id: string,
    state: StreamConnection['state'],
    lastError: string | null,
  ): Promise<StreamConnection> {
    const raw = await this.prisma.streamConnection.update({
      where: { id },
      data: { state, lastError },
    });

    return this.mapToDomain(raw);
  }

  async revoke(id: string): Promise<StreamConnection> {
    // The ciphertext is replaced, not deleted: the grant can never decrypt
    // again, and the column stays non-null for the schema.
    const raw = await this.prisma.streamConnection.update({
      where: { id },
      data: {
        state: 'REVOKED',
        accessTokenCipher: 'revoked',
        refreshTokenCipher: null,
        codeVerifierCipher: null,
        lastError: null,
      },
    });

    return this.mapToDomain(raw);
  }

  async deleteById(id: string): Promise<boolean> {
    const result = await this.prisma.streamConnection.deleteMany({
      where: { id },
    });

    return result.count > 0;
  }

  private mapToDomain(raw: PrismaStreamConnection): StreamConnection {
    return new StreamConnection({
      id: raw.id,
      providerId: raw.providerId,
      externalChannelId: raw.externalChannelId,
      displayName: raw.displayName,
      accessTokenCipher: raw.accessTokenCipher,
      refreshTokenCipher: raw.refreshTokenCipher,
      codeVerifierCipher: raw.codeVerifierCipher,
      scopes: raw.scopes,
      expiresAt: raw.expiresAt,
      refreshExpiresAt: raw.refreshExpiresAt,
      state: raw.state,
      lastRefreshedAt: raw.lastRefreshedAt,
      lastError: raw.lastError,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    });
  }
}
