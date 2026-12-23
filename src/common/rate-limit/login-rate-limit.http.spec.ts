import { Test } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../auth/auth.service';
import { AuthController } from '../../auth/auth.controller';
import { createFastifyAdapter } from '../http/fastify-adapter';
import { LoginRateLimitModule } from './login-rate-limit.module';
import { LeonAuthService } from '../../leon/auth/leon-auth.service';
import { LOGIN_RATE_LIMIT_MESSAGE } from './login-rate-limit.service';
import { LeonAuthController } from '../../leon/auth/leon-auth.controller';

type LoginHandler = ReturnType<typeof vi.fn>;
type RouteDefinition = {
  name: string;
  url: string;
  okStatus: number;
  boot: (login: LoginHandler) => Promise<NestFastifyApplication>;
};

const BASE_TIME = new Date('2026-01-01T00:00:00.000Z').getTime();
const MINUTE_MS = 60 * 1000;

const RATE_LIMIT_BODY = {
  statusCode: 429,
  message: LOGIN_RATE_LIMIT_MESSAGE,
  error: 'Too Many Requests',
};

function createLogin(): LoginHandler {
  return vi.fn(
    async (dto: { email?: string; password?: string }): Promise<unknown> => {
      if (
        dto?.email === 'good@example.com' &&
        dto?.password === 'correct-password'
      ) {
        return {
          accessToken: 'token',
          user: { id: 'user-1', email: dto.email, role: 'USER' },
        };
      }
      throw new UnauthorizedException('Credenciales inválidas.');
    },
  );
}

async function bootTique(login: LoginHandler): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [LoginRateLimitModule],
    controllers: [AuthController],
    providers: [{ provide: AuthService, useValue: { login } }],
  }).compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(),
  );
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

async function bootLeon(login: LoginHandler): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [LoginRateLimitModule],
    controllers: [LeonAuthController],
    providers: [{ provide: LeonAuthService, useValue: { login } }],
  }).compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(),
  );
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

const ROUTES: RouteDefinition[] = [
  {
    name: 'POST /api/v1/auth/login',
    url: '/api/v1/auth/login',
    okStatus: 201,
    boot: bootTique,
  },
  {
    name: 'POST /api/v1/leon/auth/login',
    url: '/api/v1/leon/auth/login',
    okStatus: 200,
    boot: bootLeon,
  },
];

function postLogin(
  app: NestFastifyApplication,
  route: RouteDefinition,
  email: string,
  password = 'wrong-password',
  extra: {
    headers?: Record<string, string>;
    remoteAddress?: string;
  } = {},
) {
  return app.inject({
    method: 'POST',
    url: route.url,
    payload: { email, password },
    headers: {
      'content-type': 'application/json',
      ...(extra.headers ?? {}),
    },
    ...(extra.remoteAddress ? { remoteAddress: extra.remoteAddress } : {}),
  });
}

async function failLogin(
  app: NestFastifyApplication,
  route: RouteDefinition,
  email: string,
  times: number,
): Promise<void> {
  for (let attempt = 0; attempt < times; attempt += 1) {
    const res = await postLogin(app, route, email);
    expect(res.statusCode).toBe(401);
  }
}

describe.each(ROUTES)('$name login rate limiting', (route) => {
  let app: NestFastifyApplication | undefined;
  let login: LoginHandler;

  beforeEach(async () => {
    vi.useRealTimers();
    login = createLogin();
    app = await route.boot(login);
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.useRealTimers();
  });

  it('blocks the 6th failed attempt for one email with 429, Retry-After and the exact Spanish message', async () => {
    await failLogin(app!, route, 'target@example.com', 5);

    const blocked = await postLogin(app!, route, 'target@example.com');

    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBe('900');
    expect(blocked.json()).toEqual(RATE_LIMIT_BODY);
    expect(login).toHaveBeenCalledTimes(5);
  });

  it('normalizes the email (trim + lowercase) for the per-email counter', async () => {
    await failLogin(app!, route, 'Target@Example.com', 5);

    const blocked = await postLogin(app!, route, '  target@EXAMPLE.com  ');

    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBe('900');
  });

  it('blocks after 20 attempts from one IP across different emails', async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const res = await postLogin(app!, route, `user-${attempt}@example.com`);
      expect(res.statusCode).toBe(401);
    }

    const blocked = await postLogin(app!, route, 'user-20@example.com');

    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBe('900');
    expect(blocked.json()).toEqual(RATE_LIMIT_BODY);
    expect(login).toHaveBeenCalledTimes(20);
  });

  it('answers the same 429 for an existing and an unknown email', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BASE_TIME);

    await failLogin(app!, route, 'existing@example.com', 5);
    const existingBlocked = await postLogin(
      app!,
      route,
      'existing@example.com',
    );

    await failLogin(app!, route, 'unknown@example.com', 5);
    const unknownBlocked = await postLogin(app!, route, 'unknown@example.com');

    expect(existingBlocked.statusCode).toBe(429);
    expect(unknownBlocked.statusCode).toBe(429);
    expect({
      statusCode: existingBlocked.statusCode,
      body: existingBlocked.json(),
      retryAfter: existingBlocked.headers['retry-after'],
    }).toEqual({
      statusCode: unknownBlocked.statusCode,
      body: unknownBlocked.json(),
      retryAfter: unknownBlocked.headers['retry-after'],
    });
    expect(existingBlocked.json()).toEqual(RATE_LIMIT_BODY);
    expect(existingBlocked.headers['retry-after']).toBe('900');
  });

  it('resets the per-email failure counter after a successful login', async () => {
    await failLogin(app!, route, 'good@example.com', 4);

    const success = await postLogin(
      app!,
      route,
      'good@example.com',
      'correct-password',
    );
    expect(success.statusCode).toBe(route.okStatus);

    const firstAfterSuccess = await postLogin(app!, route, 'good@example.com');
    const secondAfterSuccess = await postLogin(app!, route, 'good@example.com');

    expect(firstAfterSuccess.statusCode).toBe(401);
    expect(secondAfterSuccess.statusCode).toBe(401);
  });

  it('does not call the auth service (no bcrypt or database work) once limited', async () => {
    await failLogin(app!, route, 'limited@example.com', 5);
    login.mockClear();

    const blocked = await postLogin(app!, route, 'limited@example.com');

    expect(blocked.statusCode).toBe(429);
    expect(login).not.toHaveBeenCalled();
  });

  it('grows the lockout on a repeated breach and caps it at one hour', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let now = BASE_TIME;
    vi.setSystemTime(now);
    const email = 'repeat@example.com';

    await failLogin(app!, route, email, 5);
    const firstBreach = await postLogin(app!, route, email);
    expect(firstBreach.statusCode).toBe(429);
    expect(firstBreach.headers['retry-after']).toBe('900');

    const steps = [
      { advanceMs: 15 * MINUTE_MS + 1000, retryAfter: '1800' },
      { advanceMs: 30 * MINUTE_MS + 1000, retryAfter: '3600' },
      { advanceMs: 60 * MINUTE_MS + 1000, retryAfter: '3600' },
    ];

    for (const step of steps) {
      now += step.advanceMs;
      vi.setSystemTime(now);
      await failLogin(app!, route, email, 5);
      const blocked = await postLogin(app!, route, email);
      expect(blocked.statusCode).toBe(429);
      expect(blocked.headers['retry-after']).toBe(step.retryAfter);
    }
  });

  it('ignores a spoofed X-Forwarded-For from a non-trusted peer', async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const res = await postLogin(
        app!,
        route,
        `spoof-${attempt}@example.com`,
        'wrong-password',
        {
          headers: { 'x-forwarded-for': `198.51.100.${attempt + 1}` },
          remoteAddress: '203.0.113.10',
        },
      );
      expect(res.statusCode).toBe(401);
    }

    const blocked = await postLogin(
      app!,
      route,
      'spoof-20@example.com',
      'wrong-password',
      {
        headers: { 'x-forwarded-for': '198.51.100.200' },
        remoteAddress: '203.0.113.10',
      },
    );

    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBe('900');
    expect(login).toHaveBeenCalledTimes(20);
  });

  it('reads the client IP from X-Forwarded-For when the peer is the trusted proxy', async () => {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const res = await postLogin(
        app!,
        route,
        `proxy-${attempt}@example.com`,
        'wrong-password',
        {
          headers: { 'x-forwarded-for': '198.51.100.10' },
          remoteAddress: '172.18.0.2',
        },
      );
      expect(res.statusCode).toBe(401);
    }

    const blocked = await postLogin(
      app!,
      route,
      'proxy-20@example.com',
      'wrong-password',
      {
        headers: { 'x-forwarded-for': '198.51.100.10' },
        remoteAddress: '172.18.0.2',
      },
    );
    expect(blocked.statusCode).toBe(429);

    const otherClient = await postLogin(
      app!,
      route,
      'proxy-other@example.com',
      'wrong-password',
      {
        headers: { 'x-forwarded-for': '198.51.100.11' },
        remoteAddress: '172.18.0.2',
      },
    );
    expect(otherClient.statusCode).toBe(401);
  });
});
