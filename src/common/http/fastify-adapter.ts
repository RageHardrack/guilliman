import { FastifyAdapter } from '@nestjs/platform-fastify';

import { enforceStrictJsonBodies } from './request-body-policy';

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

/** Explicit request body ceiling: 1 MiB for every Fastify route, MCP included. */
export const DEFAULT_BODY_LIMIT_BYTES = 1024 * 1024;

export function createFastifyAdapter(): FastifyAdapter {
  const adapter = new FastifyAdapter({
    trustProxy: [...TRUSTED_PROXY_RANGES],
    bodyLimit: DEFAULT_BODY_LIMIT_BYTES,
  });
  enforceStrictJsonBodies(adapter);
  return adapter;
}
