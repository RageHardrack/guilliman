import { ConfigService } from '@nestjs/config';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import type { FastifyReply, FastifyRequest } from 'fastify';

import { OverlayFeedTokenService } from '../../application/services/overlay-feed-token.service';
import { OverlayFeedTokenRecord } from '../../application/ports/overlay-feed-token.repository.port';
import {
  applyFeedCorsAllowList,
  feedAllowedOrigins,
  stripFeedQueryToken,
} from '../services/stream-feed-request.hook';

interface FeedGuardRequest {
  headers?: Record<string, string | string[] | undefined>;
  overlayFeedToken?: OverlayFeedTokenRecord;
}

const BEARER = /^Bearer[ \t]+(\S+)[ \t]*$/i;

/**
 * Authenticates the SSE feed (D6) with `Authorization: Bearer ovft_…` only.
 * A browser `EventSource` cannot send headers, so the overlay's Nitro proxy
 * holds the token server-side and sends this header; the query-string carrier
 * (`?token=`) was removed by AUTH-14 and a query token never authenticates.
 *
 * Every refusal is the same `401` body: missing, malformed, unknown or revoked.
 * The token is never logged, and the guard never reads the row's hash back.
 */
@Injectable()
export class OverlayFeedTokenGuard implements CanActivate {
  constructor(
    private readonly tokens: OverlayFeedTokenService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FeedGuardRequest>();
    // A1: strip any query token from the URL so nothing downstream can log it.
    stripFeedQueryToken(context.switchToHttp().getRequest<FastifyRequest>());
    // A2: the allow-list wins over the global CORS, refusals included.
    applyFeedCorsAllowList(
      context.switchToHttp().getResponse<FastifyReply>(),
      this.header(request, 'origin'),
      feedAllowedOrigins(this.config),
    );
    const header = this.header(request, 'authorization');
    const bearer = header === undefined ? null : BEARER.exec(header);
    const raw =
      bearer !== null && bearer[1] !== undefined ? bearer[1] : undefined;
    const verified = raw === undefined ? null : await this.tokens.verify(raw);
    if (verified === null) {
      throw new UnauthorizedException({
        status: 'error',
        reason: 'invalid_token',
      });
    }
    request.overlayFeedToken = verified;

    return true;
  }

  private header(request: FeedGuardRequest, name: string): string | undefined {
    const value =
      request.headers?.[name] ?? request.headers?.[name.toLowerCase()];

    return Array.isArray(value) ? value[0] : value;
  }
}
