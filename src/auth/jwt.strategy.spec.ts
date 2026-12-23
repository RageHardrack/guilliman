import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';

import { Role } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { JwtStrategy } from './jwt.strategy';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';

const JWT_SECRET = 'a'.repeat(32);
const OTHER_SECRET = 'c'.repeat(32);
const payload = {
  sub: 'user-1',
  email: 'user@example.com',
  role: Role.USER,
  app: 'TIQUE',
  tv: 0,
};

interface StrategyUser {
  id: string;
  email: string;
  role: Role;
  isActive: boolean;
  tokenVersion: number;
}

const storedUser: StrategyUser = {
  id: 'user-1',
  email: 'user@example.com',
  role: Role.USER,
  isActive: true,
  tokenVersion: 0,
};

function configWith(secret: string): ConfigService {
  return {
    get: (key: string) => (key === 'JWT_SECRET' ? secret : undefined),
  } as unknown as ConfigService;
}

function prismaWith(user: StrategyUser | null = storedUser): PrismaService {
  return {
    user: {
      findUnique: async () => user,
    },
  } as unknown as PrismaService;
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
      new JwtStrategy(configWith(JWT_SECRET), prismaWith()),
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
      new JwtStrategy(configWith(JWT_SECRET), prismaWith()),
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
      new JwtStrategy(configWith(JWT_SECRET), prismaWith()),
      token,
    );

    expect(result.error).toBeInstanceOf(Error);
    expect((result.error as Error).message).toMatch(/invalid algorithm/i);
    expect(result.user).toBeUndefined();
  });

  it('rejects a pre-hardening token without app or tv claims', async () => {
    const token = new JwtService({ secret: JWT_SECRET }).sign(
      {
        sub: 'user-1',
        email: 'user@example.com',
        role: Role.USER,
      },
      { algorithm: 'HS256' },
    );

    const result = await authenticate(
      new JwtStrategy(configWith(JWT_SECRET), prismaWith()),
      token,
    );

    expect(result.error).toBeInstanceOf(Error);
    expect(result.user).toBeUndefined();
  });

  it('rejects a token whose tv differs from the stored tokenVersion', async () => {
    const token = new JwtService({ secret: JWT_SECRET }).sign(
      { ...payload, tv: 1 },
      { algorithm: 'HS256' },
    );

    const result = await authenticate(
      new JwtStrategy(configWith(JWT_SECRET), prismaWith()),
      token,
    );

    expect(result.error).toBeInstanceOf(Error);
    expect(result.user).toBeUndefined();
  });

  it('rejects a token when the stored user is missing or inactive', async () => {
    const token = new JwtService({ secret: JWT_SECRET }).sign(payload, {
      algorithm: 'HS256',
    });

    const missing = await authenticate(
      new JwtStrategy(configWith(JWT_SECRET), prismaWith(null)),
      token,
    );
    const inactive = await authenticate(
      new JwtStrategy(
        configWith(JWT_SECRET),
        prismaWith({ ...storedUser, isActive: false }),
      ),
      token,
    );

    expect(missing.error).toBeInstanceOf(Error);
    expect(missing.user).toBeUndefined();
    expect(inactive.error).toBeInstanceOf(Error);
    expect(inactive.user).toBeUndefined();
  });
});
