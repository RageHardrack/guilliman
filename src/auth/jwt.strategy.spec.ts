import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

import { Role } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { JwtStrategy } from './jwt.strategy';

const JWT_SECRET = 'a'.repeat(32);
const OTHER_SECRET = 'c'.repeat(32);
const payload = {
  sub: 'user-1',
  email: 'user@example.com',
  role: Role.USER,
};

function configWith(secret: string): ConfigService {
  return {
    get: (key: string) => (key === 'JWT_SECRET' ? secret : undefined),
  } as unknown as ConfigService;
}

function authenticate(strategy: JwtStrategy, token: string) {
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

describe('JwtStrategy verification', () => {
  it('accepts a valid HS256 token signed with JWT_SECRET', async () => {
    const token = new JwtService({ secret: JWT_SECRET }).sign(payload, {
      algorithm: 'HS256',
    });

    const result = await authenticate(
      new JwtStrategy(configWith(JWT_SECRET)),
      token,
    );

    expect(result.error).toBeUndefined();
    expect(result.user).toEqual({
      userId: 'user-1',
      email: 'user@example.com',
      role: Role.USER,
    });
  });

  it('rejects a token signed with another secret', async () => {
    const token = new JwtService({ secret: OTHER_SECRET }).sign(payload, {
      algorithm: 'HS256',
    });

    const result = await authenticate(
      new JwtStrategy(configWith(JWT_SECRET)),
      token,
    );

    expect(result.error).toBeInstanceOf(Error);
    expect(result.user).toBeUndefined();
  });

  it('rejects an HS512 token even when signed with JWT_SECRET', async () => {
    const token = new JwtService({ secret: JWT_SECRET }).sign(payload, {
      algorithm: 'HS512',
    });

    const result = await authenticate(
      new JwtStrategy(configWith(JWT_SECRET)),
      token,
    );

    expect(result.error).toBeInstanceOf(Error);
    expect((result.error as Error).message).toMatch(/invalid algorithm/i);
    expect(result.user).toBeUndefined();
  });
});
