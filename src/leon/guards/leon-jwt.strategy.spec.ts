import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';

import { LeonRole } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { LeonJwtStrategy } from './leon-jwt.strategy';

const JWT_SECRET = 'a'.repeat(32);
const LEON_JWT_SECRET = 'b'.repeat(32);
const payload = {
  sub: 'leon-1',
  email: 'player@example.com',
  role: LeonRole.USER,
  app: 'LEON' as const,
};

function configWith(jwtSecret: string, leonSecret: string): ConfigService {
  const values: Record<string, string> = {
    JWT_SECRET: jwtSecret,
    LEON_JWT_SECRET: leonSecret,
  };
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

function authenticate(strategy: LeonJwtStrategy, token: string) {
  return new Promise<{ user?: unknown; error?: unknown }>((resolve) => {
    const target = strategy as unknown as {
      success: (user: unknown, info?: unknown) => void;
      fail: (challenge: unknown) => void;
      error: (error: unknown) => void;
      authenticate: (req: unknown) => void;
    };
    target.success = (user) => resolve({ user });
    target.fail = (challenge) => resolve({ error: challenge });
    target.error = (error) => resolve({ error });
    target.authenticate({
      headers: { authorization: `Bearer ${token}` },
    });
  });
}

describe('LeonJwtStrategy verification', () => {
  it('accepts a valid HS256 token signed with LEON_JWT_SECRET and app LEON', async () => {
    const token = new JwtService({ secret: LEON_JWT_SECRET }).sign(payload, {
      algorithm: 'HS256',
    });

    const result = await authenticate(
      new LeonJwtStrategy(configWith(JWT_SECRET, LEON_JWT_SECRET)),
      token,
    );

    expect(result.error).toBeUndefined();
    expect(result.user).toEqual({
      userId: 'leon-1',
      email: 'player@example.com',
      role: LeonRole.USER,
      app: 'LEON',
    });
  });

  it('rejects a token signed with JWT_SECRET instead of LEON_JWT_SECRET', async () => {
    const token = new JwtService({ secret: JWT_SECRET }).sign(payload, {
      algorithm: 'HS256',
    });

    const result = await authenticate(
      new LeonJwtStrategy(configWith(JWT_SECRET, LEON_JWT_SECRET)),
      token,
    );

    expect(result.error).toBeInstanceOf(Error);
    expect(result.user).toBeUndefined();
  });

  it('rejects an HS512 token even when signed with LEON_JWT_SECRET', async () => {
    const token = new JwtService({ secret: LEON_JWT_SECRET }).sign(payload, {
      algorithm: 'HS512',
    });

    const result = await authenticate(
      new LeonJwtStrategy(configWith(JWT_SECRET, LEON_JWT_SECRET)),
      token,
    );

    expect(result.error).toBeInstanceOf(Error);
    expect((result.error as Error).message).toMatch(/invalid algorithm/i);
    expect(result.user).toBeUndefined();
  });

  it('still rejects a token whose app claim is not LEON', async () => {
    const token = new JwtService({ secret: LEON_JWT_SECRET }).sign(
      { ...payload, app: 'TIQUE' },
      { algorithm: 'HS256' },
    );

    const result = await authenticate(
      new LeonJwtStrategy(configWith(JWT_SECRET, LEON_JWT_SECRET)),
      token,
    );

    expect(result.error).toBeInstanceOf(UnauthorizedException);
    expect(result.user).toBeUndefined();
  });
});
