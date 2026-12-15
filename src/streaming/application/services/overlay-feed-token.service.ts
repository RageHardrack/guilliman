import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { StreamingDomainError } from '../../domain/streaming-domain-error';
import {
  OverlayFeedTokenRecord,
  OverlayFeedTokenRepository,
} from '../ports/overlay-feed-token.repository.port';
import {
  assertOverlayFeedTokenName,
  generateOverlayFeedToken,
  hashOverlayFeedToken,
  isOverlayFeedTokenWellFormed,
} from '../../domain/overlay-feed-token';

export interface CreatedOverlayFeedTokenView {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  /** The plaintext: returned here and only here (D6). */
  readonly token: string;
}

export interface OverlayFeedTokenListView {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
  readonly revokedAt: string | null;
}

/**
 * The feed's credential service (D6): mint, list, revoke and verify a
 * read-only overlay token. The plaintext never touches the database and never
 * reaches a log; verification is a hash lookup, so revoked, unknown and
 * malformed values all answer null and the guard fails closed.
 */
@Injectable()
export class OverlayFeedTokenService {
  private readonly logger = new Logger(OverlayFeedTokenService.name);

  constructor(private readonly repository: OverlayFeedTokenRepository) {}

  async create(name: unknown): Promise<CreatedOverlayFeedTokenView> {
    let normalized: string;
    try {
      normalized = assertOverlayFeedTokenName(name);
    } catch (error) {
      if (error instanceof StreamingDomainError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
    const plaintext = generateOverlayFeedToken();
    const created = await this.repository.create({
      name: normalized,
      tokenHash: hashOverlayFeedToken(plaintext),
    });

    return {
      id: created.id,
      name: created.name,
      createdAt: created.createdAt.toISOString(),
      token: plaintext,
    };
  }

  async list(): Promise<OverlayFeedTokenListView[]> {
    const tokens = await this.repository.list();

    return tokens.map((token) => ({
      id: token.id,
      name: token.name,
      createdAt: token.createdAt.toISOString(),
      lastUsedAt:
        token.lastUsedAt === null ? null : token.lastUsedAt.toISOString(),
      revokedAt:
        token.revokedAt === null ? null : token.revokedAt.toISOString(),
    }));
  }

  async revoke(id: string): Promise<{ status: 'revoked' }> {
    const revoked = await this.repository.revoke(id, new Date());
    if (!revoked) {
      throw new NotFoundException('Overlay feed token not found');
    }

    return { status: 'revoked' };
  }

  /** Resolves a live token, or null. Records the last use as bookkeeping. */
  async verify(raw: unknown): Promise<OverlayFeedTokenRecord | null> {
    if (!isOverlayFeedTokenWellFormed(raw)) {
      return null;
    }
    const found = await this.repository.findActiveByHash(
      hashOverlayFeedToken(raw),
    );
    if (found === null) {
      return null;
    }
    try {
      await this.repository.touchLastUsed(found.id, new Date());
    } catch {
      // Bookkeeping only: a failed write must not reject a valid token.
      this.logger.warn(`streaming.feed.token.last_used_failed (${found.id})`);
    }

    return found;
  }
}
