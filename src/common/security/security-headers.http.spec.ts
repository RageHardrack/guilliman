import { Test } from '@nestjs/testing';
import { Controller, Get } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { afterEach, describe, expect, it } from 'vitest';

import { configureSwagger } from '../../swagger';
import { createFastifyAdapter } from '../http/fastify-adapter';
import {
  API_CONTENT_SECURITY_POLICY,
  SWAGGER_CONTENT_SECURITY_POLICY,
  configureSecurityHeaders,
} from './configure-security-headers';

const URL = '/api/v1';

@Controller('health')
class SecurityProbeController {
  @Get()
  public health(): { status: string } {
    return { status: 'ok' };
  }
}

describe('AUTH-10 HTTP security headers', () => {
  let app: NestFastifyApplication | undefined;

  const bootApp = async (
    env: Readonly<Record<string, string | undefined>> = {},
  ): Promise<NestFastifyApplication> => {
    const moduleRef = await Test.createTestingModule({
      controllers: [SecurityProbeController],
    }).compile();
    const instance = moduleRef.createNestApplication<NestFastifyApplication>(
      createFastifyAdapter(),
      { logger: false },
    );
    instance.setGlobalPrefix('api/v1');
    configureSecurityHeaders(instance, env);
    configureSwagger(instance, env);
    await instance.init();
    await instance.getHttpAdapter().getInstance().ready();
    app = instance;
    return instance;
  };

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('sends nosniff, no-referrer, frame denial and a JSON API CSP on a normal route', async () => {
    const instance = await bootApp();

    const res = await instance.inject({ method: 'GET', url: `${URL}/health` });

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['x-frame-options']).toBe('DENY');
    const csp = String(res.headers['content-security-policy']);
    expect(csp.split(';').map((directive) => directive.trim())).toEqual(
      API_CONTENT_SECURITY_POLICY.split(';').map((directive) =>
        directive.trim(),
      ),
    );
    expect(csp).not.toContain("'self'");
    // HSTS belongs to nginx-proxy; the API must not emit a conflicting value.
    expect(res.headers['strict-transport-security']).toBeUndefined();
  });

  it('keeps Swagger UI and its OpenAPI JSON served with a docs-scoped CSP', async () => {
    const instance = await bootApp({ SWAGGER_ENABLED: 'true' });

    const docs = await instance.inject({
      method: 'GET',
      url: `${URL}/docs`,
    });
    const openapi = await instance.inject({
      method: 'GET',
      url: `${URL}/docs-json`,
    });
    const health = await instance.inject({
      method: 'GET',
      url: `${URL}/health`,
    });

    expect(docs.statusCode).toBe(200);
    expect(docs.headers['content-type']).toContain('text/html');
    expect(docs.headers['content-security-policy']).toBe(
      SWAGGER_CONTENT_SECURITY_POLICY,
    );
    expect(docs.headers['x-content-type-options']).toBe('nosniff');
    expect(openapi.statusCode).toBe(200);
    expect(openapi.headers['content-security-policy']).toBe(
      SWAGGER_CONTENT_SECURITY_POLICY,
    );
    expect(health.statusCode).toBe(200);
    expect(health.headers['content-security-policy']).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
  });

  it('keeps the security headers on an error response when Swagger is disabled', async () => {
    const instance = await bootApp({ SWAGGER_ENABLED: 'false' });

    const res = await instance.inject({ method: 'GET', url: `${URL}/docs` });

    expect(res.statusCode).toBe(404);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toBe(
      API_CONTENT_SECURITY_POLICY,
    );
  });
});
