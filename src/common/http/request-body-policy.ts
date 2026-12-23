import { BadRequestException } from '@nestjs/common';
import type { FastifyAdapter } from '@nestjs/platform-fastify';

import type { FastifyRequest } from 'fastify';

import { MALFORMED_JSON_BODY } from '../../body-parsers';

export const INVALID_JSON_BODY_MESSAGE = 'Invalid JSON body';

/**
 * Routes that consume the raw or tolerant body on purpose:
 * signed webhooks need the exact bytes, Watchtower may send plain text, and
 * the MCP transport answers malformed JSON-RPC with its own Parse error.
 */
const RAW_BODY_ROUTE_SUFFIXES = [
  '/webhooks/github',
  '/webhooks/twitch',
  '/webhooks/watchtower',
  '/mcp',
] as const;

export function isRawBodyRoute(url: string): boolean {
  const path = (url.split('?', 1)[0] ?? '').replace(/\/+$/, '');

  return RAW_BODY_ROUTE_SUFFIXES.some((suffix) => path.endsWith(suffix));
}

type MaybeMalformedRequest = FastifyRequest & {
  [MALFORMED_JSON_BODY]?: boolean;
};

/**
 * AUTH-12: the JSON parser keeps malformed bytes as text so signed webhooks can
 * still verify them. Every other route refuses that malformed body with the
 * API's 400 error envelope before guards or controllers run.
 */
export function enforceStrictJsonBodies(adapter: FastifyAdapter): void {
  adapter.getInstance().addHook('preValidation', (request, _reply, done) => {
    const malformed =
      (request as MaybeMalformedRequest)[MALFORMED_JSON_BODY] === true;
    if (malformed && !isRawBodyRoute(request.url)) {
      done(new BadRequestException(INVALID_JSON_BODY_MESSAGE));
      return;
    }
    done();
  });
}
