import { Test } from '@nestjs/testing';
import { Controller, Get, Post } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createFastifyAdapter } from '../http/fastify-adapter';
import { CORS_ORIGINS_VARIABLE, parseCorsOrigins } from './cors-origins';
import {
  CORS_EMPTY_WARNING,
  configureCors,
  type CorsLogger,
} from './configure-cors';

const TIQUE_ORIGIN = 'https://tique.example.com';
const LEON_ORIGIN = 'https://leon.example.com';
const EVIL_ORIGIN = 'https://evil.example.com';
const LOCAL_TIQUE_ORIGIN = 'http://tique.localhost:1355';

@Controller('health')
class CorsProbeController {
  @Get()
  public health(): { status: string } {
    return { status: 'ok' };
  }

  @Post()
  public echo(): { ok: boolean } {
    return { ok: true };
  }
}

function createLogger() {
  return { warn: vi.fn<(message: string) => void>() };
}

async function bootApp(
  raw: string | undefined,
  logger: CorsLogger = createLogger(),
): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    controllers: [CorsProbeController],
  }).compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(),
  );
  app.setGlobalPrefix('api/v1');
  configureCors(app, raw, logger);
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

function preflight(
  app: NestFastifyApplication,
  origin: string,
  requestMethod = 'GET',
) {
  return app.inject({
    method: 'OPTIONS',
    url: '/api/v1/health',
    headers: {
      origin,
      'access-control-request-method': requestMethod,
      'access-control-request-headers': 'authorization,content-type',
    },
  });
}

async function expectBootRejection(entry: string): Promise<Error> {
  const moduleRef = await Test.createTestingModule({
    controllers: [CorsProbeController],
  }).compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(),
  );

  let thrown: unknown;
  try {
    configureCors(app, entry, createLogger());
  } catch (error) {
    thrown = error;
  }
  await moduleRef.close();

  expect(thrown).toBeInstanceOf(Error);
  return thrown as Error;
}

describe('S7 CORS allowlist over HTTP', () => {
  let app: NestFastifyApplication | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('echoes the origin and advertises the preflight for an allowed origin', async () => {
    app = await bootApp(`${TIQUE_ORIGIN},${LEON_ORIGIN}`);

    const res = await preflight(app, TIQUE_ORIGIN, 'POST');

    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(TIQUE_ORIGIN);
    expect(String(res.headers['access-control-allow-methods'])).toContain(
      'POST',
    );
    expect(String(res.headers['access-control-allow-methods'])).toContain(
      'OPTIONS',
    );
    expect(res.headers['access-control-allow-headers']).toBe(
      'authorization,content-type',
    );
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    expect(String(res.headers.vary)).toContain('Origin');
  });

  it('echoes an allowed origin on a simple request without credentials', async () => {
    app = await bootApp(TIQUE_ORIGIN);

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: TIQUE_ORIGIN },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(res.headers['access-control-allow-origin']).toBe(TIQUE_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('answers a disallowed browser origin without Access-Control-Allow-Origin', async () => {
    app = await bootApp(TIQUE_ORIGIN);

    const simple = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: EVIL_ORIGIN },
    });
    const options = await preflight(app, EVIL_ORIGIN);

    expect(simple.statusCode).toBe(200);
    expect(simple.headers['access-control-allow-origin']).toBeUndefined();
    expect(options.headers['access-control-allow-origin']).toBeUndefined();
    expect(options.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('matches origins exactly, including scheme and port', async () => {
    app = await bootApp(`https://tique.example.com,${LOCAL_TIQUE_ORIGIN}`);

    const wrongScheme = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: 'http://tique.example.com' },
    });
    const local = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: LOCAL_TIQUE_ORIGIN },
    });

    expect(wrongScheme.headers['access-control-allow-origin']).toBeUndefined();
    expect(local.headers['access-control-allow-origin']).toBe(
      LOCAL_TIQUE_ORIGIN,
    );
  });

  it('tolerates whitespace around comma-separated entries', async () => {
    app = await bootApp(
      `  ${TIQUE_ORIGIN} ,\t${LEON_ORIGIN}  ,  ${LOCAL_TIQUE_ORIGIN} `,
    );

    for (const origin of [TIQUE_ORIGIN, LEON_ORIGIN, LOCAL_TIQUE_ORIGIN]) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { origin },
      });
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }
  });

  it('keeps requests without an Origin header working exactly as before', async () => {
    app = await bootApp(TIQUE_ORIGIN);

    const get = await app.inject({ method: 'GET', url: '/api/v1/health' });
    const post = await app.inject({ method: 'POST', url: '/api/v1/health' });

    expect(get.statusCode).toBe(200);
    expect(get.json()).toEqual({ status: 'ok' });
    expect(get.headers['access-control-allow-origin']).toBeUndefined();
    expect(post.statusCode).toBe(201);
    expect(post.json()).toEqual({ ok: true });
    expect(post.headers['access-control-allow-origin']).toBeUndefined();
  });

  it.each([undefined, '', '   ', ',,'])(
    'boots with no allowed origin and one warning naming %s when the variable is empty',
    async (raw) => {
      const logger = createLogger();
      app = await bootApp(raw, logger);

      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/health',
        headers: { origin: TIQUE_ORIGIN },
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(CORS_EMPTY_WARNING);
      expect(CORS_EMPTY_WARNING).toContain(CORS_ORIGINS_VARIABLE);
    },
  );

  it('boots without any warning when origins are configured', async () => {
    const logger = createLogger();
    app = await bootApp(TIQUE_ORIGIN, logger);

    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('does not duplicate a warning per request when the variable is empty', async () => {
    const logger = createLogger();
    app = await bootApp('', logger);

    await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: TIQUE_ORIGIN },
    });
    await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { origin: EVIL_ORIGIN },
    });

    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['*', '*'],
    ['https://tique.example.com/', 'https://tique.example.com/'],
    ['https://tique.example.com/app', 'https://tique.example.com/app'],
    ['https://*.example.com', 'https://*.example.com'],
    ['tique.example.com', 'tique.example.com'],
    ['ftp://tique.example.com', 'ftp://tique.example.com'],
    ['https://tique.example.com?x=1', 'https://tique.example.com?x=1'],
  ])(
    'rejects the invalid entry %s at boot with a message naming the variable',
    async (entry) => {
      const error = await expectBootRejection(entry);

      expect(error.message).toContain(CORS_ORIGINS_VARIABLE);
      expect(error.message).toContain(entry);
    },
  );

  it('rejects a mixed list at boot even when the other entries are valid', async () => {
    const error = await expectBootRejection(
      `${TIQUE_ORIGIN},https://tique.example.com/`,
    );

    expect(error.message).toContain(CORS_ORIGINS_VARIABLE);
    expect(error.message).toContain('https://tique.example.com/');
  });
});

describe('parseCorsOrigins (pure)', () => {
  it('returns no origins for undefined or blank input', () => {
    expect(parseCorsOrigins(undefined)).toEqual({ origins: [], invalid: [] });
    expect(parseCorsOrigins('  ,, ')).toEqual({ origins: [], invalid: [] });
  });

  it('accepts exact http and https origins and dedupes them in order', () => {
    expect(
      parseCorsOrigins(
        ` ${TIQUE_ORIGIN}, ${LOCAL_TIQUE_ORIGIN}, ${TIQUE_ORIGIN} `,
      ),
    ).toEqual({
      origins: [TIQUE_ORIGIN, LOCAL_TIQUE_ORIGIN],
      invalid: [],
    });
  });

  it('never accepts a wildcard', () => {
    const parsed = parseCorsOrigins('*');

    expect(parsed.origins).toEqual([]);
    expect(parsed.invalid).toHaveLength(1);
  });
});
