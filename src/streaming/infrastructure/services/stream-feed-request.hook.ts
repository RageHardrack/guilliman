import { ConfigService } from '@nestjs/config';

import type { FastifyReply, FastifyRequest } from 'fastify';

export const DEFAULT_FEED_ALLOWED_ORIGINS = 'https://overlay.dragon-azul.dev';
const FEED_PATH_SUFFIX = '/streaming/feed';

/**
 * The feed's request rules (A1, A2), shared by the guard and the controller so
 * they run before the handler and before any refusal is written:
 *
 * - **A1:** `?token=ovft_…` is stripped from the request URL before anything can
 *   log it (the documented fallback carrier, R11). The guard reads the value
 *   from `request.overlayFeedQueryToken`, so the header stays the default
 *   carrier. A proxy access log still records the original query line, which
 *   R11 accepts.
 * - **A2:** the feed's origin allow-list overrides the application's permissive
 *   global CORS, including on a `401`/`429`, so a disallowed origin never gets
 *   an `access-control-allow-origin` echo.
 */
export interface FeedRequest extends FastifyRequest {
  overlayFeedQueryToken?: string;
}

export function isFeedRequestUrl(url: string | undefined): boolean {
  if (url === undefined) {
    return false;
  }

  return (url.split('?')[0] ?? '').endsWith(FEED_PATH_SUFFIX);
}

/** Pure, so the stripping rule is testable without a server. */
export function sanitizeFeedUrl(url: string): {
  url: string;
  token: string | null;
} {
  const separator = url.indexOf('?');
  if (separator < 0) {
    return { url, token: null };
  }
  const path = url.slice(0, separator);
  const params = new URLSearchParams(url.slice(separator + 1));
  const token = params.get('token');
  if (token === null) {
    return { url, token: null };
  }
  params.delete('token');
  const rest = params.toString();

  return { url: rest === '' ? path : `${path}?${rest}`, token };
}

export function feedAllowedOrigins(config: ConfigService): string[] {
  return (
    config.get<string>('STREAM_FEED_ALLOWED_ORIGINS') ??
    DEFAULT_FEED_ALLOWED_ORIGINS
  )
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

/** Exact echo for an allowed origin; no header at all for any other. */
export function applyFeedCorsAllowList(
  reply: Pick<FastifyReply, 'header' | 'removeHeader'>,
  origin: string | undefined,
  allowedOrigins: readonly string[],
): void {
  if (origin === undefined || origin === '') {
    return;
  }
  if (allowedOrigins.includes(origin)) {
    reply.header('access-control-allow-origin', origin);
    reply.header('vary', 'origin');

    return;
  }
  reply.removeHeader('access-control-allow-origin');
  reply.removeHeader('access-control-allow-credentials');
}

/** Strips `?token=` from a feed request and hands it to the guard. */
export function takeFeedQueryToken(request: FeedRequest): void {
  const rawUrl = request.raw?.url;
  if (!isFeedRequestUrl(rawUrl) || rawUrl === undefined) {
    return;
  }
  const sanitized = sanitizeFeedUrl(rawUrl);
  if (sanitized.token === null) {
    return;
  }
  request.overlayFeedQueryToken = sanitized.token;
  request.raw.url = sanitized.url;
}
