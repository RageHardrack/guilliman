import { Logger } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';

import {
  CORS_ORIGINS_VARIABLE,
  parseCorsOrigins,
  type InvalidCorsOrigin,
} from './cors-origins';

export const CORS_METHODS = [
  'GET',
  'HEAD',
  'PUT',
  'PATCH',
  'POST',
  'DELETE',
  'OPTIONS',
] as const;

export const CORS_EMPTY_WARNING = `${CORS_ORIGINS_VARIABLE} is missing or empty: no cross-origin browser origin is allowed. Set it to a comma-separated list of exact origins (scheme://host[:port]).`;

export interface CorsLogger {
  warn(message: string): void;
}

/**
 * Replaces the permissive CORS policy with the `CORS_ORIGINS` allowlist
 * (AUTH-9, S7).
 *
 * - Invalid entries reject the boot with a message naming the variable and
 *   each offending entry.
 * - A missing or empty variable does not prevent boot: it logs one warning
 *   naming the variable and allows no cross-origin origin.
 * - Requests without an `Origin` header (server-to-server MCP, webhooks,
 *   SSR, curl, health probes) are untouched.
 * - No client authenticates with cookies (Tique and Leon send Bearer tokens
 *   from storage, the blog is server-rendered), so `credentials` stays off.
 */
export function configureCors(
  app: Pick<NestFastifyApplication, 'enableCors'>,
  raw: string | undefined,
  logger: CorsLogger = new Logger('CORS'),
): void {
  const { origins, invalid } = parseCorsOrigins(raw);

  if (invalid.length > 0) {
    throw new Error(invalidCorsOriginsMessage(invalid));
  }

  if (origins.length === 0) {
    logger.warn(CORS_EMPTY_WARNING);
  }

  app.enableCors({
    origin: origins,
    methods: [...CORS_METHODS],
    credentials: false,
  });
}

export function invalidCorsOriginsMessage(
  invalid: readonly InvalidCorsOrigin[],
): string {
  const entries = invalid
    .map(({ entry, reason }) => `"${entry}" (${reason})`)
    .join('; ');

  return `Invalid ${CORS_ORIGINS_VARIABLE}: ${entries}. Every entry must be an exact origin "scheme://host[:port]" with no trailing slash, wildcard, path, query or fragment.`;
}
