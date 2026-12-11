import { ConfigService } from '@nestjs/config';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import type { FastifyReply } from 'fastify';

import { OverlayFeedTokenService } from '../../application/services/overlay-feed-token.service';
import { OverlayFeedTokenRecord } from '../../application/ports/overlay-feed-token.repository.port';
import {
  FeedRequest,
  applyFeedCorsAllowList,
  feedAllowedOrigins,
  takeFeedQueryToken,
} from '../services/stream-feed-request.hook';

interface FeedGuardRequest extends Partial<FeedRequest> {
  headers?: Record<string, string | string[] | undefined>;
  query?: Record<string, unknown>;
  overlayFeedToken?: OverlayFeedTokenRecord;
}

const BEARER = /^Bearer[ \t]+(\S+)[ \t]*$/i;

/**
 * Authenticates the SSE feed (D6). A browser `EventSource` cannot send headers,
 * so the token arrives as `Authorization: Bearer ovft_…` (a non-browser client,
 * the overlay's Nitro proxy) **or** as `?token=ovft_…` (the documented
 * fallback, R11).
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
    // A1: strip the query token before anything downstream can log the URL.
    takeFeedQueryToken(request as FeedRequest);
    // A2: the allow-list wins over the global CORS, refusals included.
    applyFeedCorsAllowList(
      context.switchToHttp().getResponse<FastifyReply>(),
      this.header(request, 'origin'),
      feedAllowedOrigins(this.config),
    );
    const header = this.header(request, 'authorization');
    const bearer = header === undefined ? null : BEARER.exec(header);
    // The request hook strips `?token=` from the URL (A1) and hands the value
    // over here, so nothing downstream can log it.
    const query =
      (request as { overlayFeedQueryToken?: string }).overlayFeedQueryToken ??
      request.query?.token;
    const raw =
      bearer !== null && bearer[1] !== undefined
        ? bearer[1]
        : typeof query === 'string'
          ? query
          : undefined;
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
