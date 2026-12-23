import type { NestFastifyApplication } from '@nestjs/platform-fastify';

import fastifyHelmet from '@fastify/helmet';

import { SWAGGER_PATH, isSwaggerEnabled } from '../../swagger';

type SwaggerEnv = Readonly<Record<string, string | undefined>>;

/**
 * CSP for every JSON/SSE/MCP response: nothing is loaded and the API is never
 * framed. Swagger's HTML UI gets its own relaxed policy below.
 */
export const API_CONTENT_SECURITY_POLICY =
  "default-src 'none'; frame-ancestors 'none'";

/** Swagger UI is served from the same origin and uses inline bootstrap code. */
export const SWAGGER_CONTENT_SECURITY_POLICY =
  "default-src 'self'; base-uri 'self'; connect-src 'self'; frame-ancestors 'none'; img-src 'self' data:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'";

const SWAGGER_DOCS_PATH = `/${SWAGGER_PATH}`;

export function isSwaggerDocsUrl(url: string): boolean {
  const path = url.split('?', 1)[0] ?? '';

  return (
    path === SWAGGER_DOCS_PATH ||
    path.startsWith(`${SWAGGER_DOCS_PATH}/`) ||
    path.startsWith(`${SWAGGER_DOCS_PATH}-`)
  );
}

/**
 * AUTH-10 (Phase 3 item T16b): registers `@fastify/helmet` with the headers a
 * JSON API needs. HSTS stays owned by nginx-proxy (which already sends
 * max-age=31536000), so helmet's HSTS is disabled instead of emitting a second,
 * shorter value. Swagger UI keeps working when SWAGGER_ENABLED=true because the
 * docs routes receive a docs-scoped CSP instead of the strict JSON API policy.
 */
export function configureSecurityHeaders(
  app: NestFastifyApplication,
  env: SwaggerEnv = process.env,
): void {
  const swaggerEnabled = isSwaggerEnabled(env);

  void app.register(fastifyHelmet, {
    global: true,
    hsts: false,
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
    },
    referrerPolicy: { policy: 'no-referrer' },
    frameguard: { action: 'deny' },
    xContentTypeOptions: true,
  });

  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onSend', (request, reply, payload, done) => {
      const docsRequest = swaggerEnabled && isSwaggerDocsUrl(request.url);
      reply.header(
        'content-security-policy',
        docsRequest
          ? SWAGGER_CONTENT_SECURITY_POLICY
          : API_CONTENT_SECURITY_POLICY,
      );
      done(null, payload);
    });
}
