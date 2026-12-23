import { FastifyAdapter } from '@nestjs/platform-fastify';

import type { FastifyRequest } from 'fastify';

/** Marks a request whose JSON body could not be parsed and stayed as text. */
export const MALFORMED_JSON_BODY = Symbol('guilliman.malformedJsonBody');

interface MaybeMalformedRequest extends FastifyRequest {
  [MALFORMED_JSON_BODY]?: boolean;
}

const toText = (body: Buffer | string | null | undefined): string =>
  Buffer.isBuffer(body) ? body.toString('utf-8') : String(body ?? '');

/**
 * Registers the application's content-type parsers.
 *
 * The JSON parser keeps the exact received bytes on `request.rawBody`, so
 * signature checks (GitHub webhooks) hash what the sender signed instead of a
 * re-serialization of the parsed body. Malformed JSON stays as text and is
 * marked on the request: webhook/MCP routes consume it, while the strict body
 * policy installed by `createFastifyAdapter` rejects it everywhere else.
 */
export function registerBodyParsers(adapter: FastifyAdapter): void {
  adapter.useBodyParser('application/json', true, {}, (request, body, done) => {
    const text = toText(body);
    if (!text.trim()) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(text));
    } catch {
      (request as MaybeMalformedRequest)[MALFORMED_JSON_BODY] = true;
      done(null, text);
    }
  });

  adapter.useBodyParser('text/plain', false, {}, (_req, body, done) => {
    done(null, toText(body));
  });

  adapter.useBodyParser('text/html', false, {}, (_req, body, done) => {
    done(null, toText(body));
  });
}
