import { Type } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';

import { describe, expect, it } from 'vitest';

import { AuthModule } from '../auth/auth.module';
import { LeonAuthModule } from '../leon/auth/leon-auth.module';
import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';

const JWT_SECRET = 'a'.repeat(32);
const LEON_JWT_SECRET = 'b'.repeat(32);

function configWith(values: Record<string, string | undefined>): ConfigService {
  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService;
}

async function compileWith(
  moduleClass: Type<unknown>,
  values: Record<string, string | undefined>,
) {
  return Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      PrismaModule,
      moduleClass,
    ],
  })
    .overrideProvider(ConfigService)
    .useValue(configWith(values))
    .overrideProvider(PrismaService)
    .useValue({})
    .compile();
}

async function compileError(
  moduleClass: Type<unknown>,
  values: Record<string, string | undefined>,
): Promise<Error> {
  try {
    await compileWith(moduleClass, values);
  } catch (error) {
    return error as Error;
  }
  throw new Error('Expected module compilation to fail');
}

describe('AuthModule JWT_SECRET boot validation (S1)', () => {
  it('refuses to boot when JWT_SECRET is missing', async () => {
    const error = await compileError(AuthModule, {});
    expect(error.message).toMatch(/JWT_SECRET/);
  });

  it('refuses to boot when JWT_SECRET is empty', async () => {
    const error = await compileError(AuthModule, { JWT_SECRET: '' });
    expect(error.message).toMatch(/JWT_SECRET/);
  });

  it('refuses to boot when JWT_SECRET is shorter than 32 characters and never prints it', async () => {
    const shortSecret = 'x'.repeat(31);
    const error = await compileError(AuthModule, { JWT_SECRET: shortSecret });

    expect(error.message).toMatch(/JWT_SECRET/);
    expect(error.message).toMatch(/32/);
    expect(error.message).not.toContain(shortSecret);
  });

  it('accepts a valid secret, signs HS256 with 7-day expiry and verifies with it', async () => {
    const moduleRef = await compileWith(AuthModule, { JWT_SECRET });
    const jwtService = moduleRef.get(JwtService);

    const token = jwtService.sign({
      sub: 'user-1',
      email: 'user@example.com',
      role: 'USER',
    });
    const decoded = jwtService.decode<{
      header: { alg: string };
      payload: {
        sub: string;
        email: string;
        role: string;
        iat: number;
        exp: number;
      };
    }>(token, { complete: true });

    expect(decoded.header.alg).toBe('HS256');
    expect(decoded.payload).toMatchObject({
      sub: 'user-1',
      email: 'user@example.com',
      role: 'USER',
    });
    expect(decoded.payload.exp - decoded.payload.iat).toBe(7 * 24 * 60 * 60);
    expect(new JwtService({ secret: JWT_SECRET }).verify(token)).toMatchObject({
      sub: 'user-1',
    });
    expect(() =>
      new JwtService({ secret: LEON_JWT_SECRET }).verify(token),
    ).toThrow();

    await moduleRef.close();
  });
});

describe('LeonAuthModule LEON_JWT_SECRET boot validation (S2)', () => {
  it('refuses to boot when LEON_JWT_SECRET is missing even if JWT_SECRET is set', async () => {
    const error = await compileError(LeonAuthModule, { JWT_SECRET });
    expect(error.message).toMatch(/LEON_JWT_SECRET/);
  });

  it('refuses to boot when LEON_JWT_SECRET is empty', async () => {
    const error = await compileError(LeonAuthModule, {
      JWT_SECRET,
      LEON_JWT_SECRET: '',
    });
    expect(error.message).toMatch(/LEON_JWT_SECRET/);
  });

  it('refuses to boot when LEON_JWT_SECRET is shorter than 32 characters and never prints it', async () => {
    const shortSecret = 'y'.repeat(31);
    const error = await compileError(LeonAuthModule, {
      JWT_SECRET,
      LEON_JWT_SECRET: shortSecret,
    });

    expect(error.message).toMatch(/LEON_JWT_SECRET/);
    expect(error.message).toMatch(/32/);
    expect(error.message).not.toContain(shortSecret);
  });

  it('refuses to boot when LEON_JWT_SECRET equals JWT_SECRET and never prints the value', async () => {
    const error = await compileError(LeonAuthModule, {
      JWT_SECRET,
      LEON_JWT_SECRET: JWT_SECRET,
    });

    expect(error.message).toMatch(/LEON_JWT_SECRET/);
    expect(error.message).toMatch(/JWT_SECRET/);
    expect(error.message).not.toContain(JWT_SECRET);
  });

  it('accepts distinct valid secrets, signs HS256 with 7-day expiry and verifies with the Leon secret', async () => {
    const moduleRef = await compileWith(LeonAuthModule, {
      JWT_SECRET,
      LEON_JWT_SECRET,
    });
    const jwtService = moduleRef.get(JwtService);

    const token = jwtService.sign({
      sub: 'leon-1',
      email: 'player@example.com',
      role: 'USER',
      app: 'LEON',
    });
    const decoded = jwtService.decode<{
      header: { alg: string };
      payload: {
        sub: string;
        email: string;
        role: string;
        app: string;
        iat: number;
        exp: number;
      };
    }>(token, { complete: true });

    expect(decoded.header.alg).toBe('HS256');
    expect(decoded.payload).toMatchObject({
      sub: 'leon-1',
      email: 'player@example.com',
      role: 'USER',
      app: 'LEON',
    });
    expect(decoded.payload.exp - decoded.payload.iat).toBe(7 * 24 * 60 * 60);
    expect(
      new JwtService({ secret: LEON_JWT_SECRET }).verify(token),
    ).toMatchObject({ sub: 'leon-1' });
    expect(() =>
      new JwtService({ secret: JWT_SECRET }).verify(token),
    ).toThrow();

    await moduleRef.close();
  });
});
