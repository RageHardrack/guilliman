import { FastifyAdapter } from '@nestjs/platform-fastify';

/**
 * Proxy peers whose `X-Forwarded-For` header is trusted.
 *
 * Production serves Guilliman behind nginx-proxy on the private Docker network
 * (RFC 1918 addresses are covered by the `uniquelocal` preset). Loopback keeps
 * local development and the in-process test harness working. A peer outside
 * those ranges is never trusted, so an internet client cannot spoof another
 * address by sending its own `X-Forwarded-For`.
 */
export const TRUSTED_PROXY_RANGES = ['loopback', 'uniquelocal'] as const;

export function createFastifyAdapter(): FastifyAdapter {
  return new FastifyAdapter({
    trustProxy: [...TRUSTED_PROXY_RANGES],
  });
}
