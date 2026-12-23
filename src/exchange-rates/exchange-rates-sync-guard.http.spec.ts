import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthModule } from '../auth/auth.module';
import { ExchangeRatesModule } from './exchange-rates.module';
import { createFastifyAdapter } from '../common/http/fastify-adapter';
import { configureValidation } from '../common/validation/configure-validation';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';
import { EXCHANGE_RATE_REPOSITORY } from './application/ports/exchange-rate.repository.port';
import { GetExchangeRatesUseCase } from './application/use-cases/get-exchange-rates.use-case';
import { SyncOfficialRatesUseCase } from './application/use-cases/sync-official-rates.use-case';

const JWT_SECRET = 't'.repeat(32);
const LEON_JWT_SECRET = 'l'.repeat(32);

const SYNC_RESULT = {
  success: true,
  synced: [{ currency: 'PEN', rate: 3.75, source: 'SUNAT' }],
  errors: [],
  timestamp: '2026-01-01T00:00:00.000Z',
};

const RATES_RESULT = {
  baseCurrency: 'USD',
  rates: { USD: 1, PEN: 3.75, VES: 36.5 },
  sources: { PEN: 'SUNAT', VES: 'BCV' },
};

interface StoredUser {
  id: string;
  email: string;
  role: Role;
  isActive: boolean;
  tokenVersion: number;
}

function createFakePrisma() {
  const users: StoredUser[] = [
    {
      id: 'admin-1',
      email: 'admin@example.com',
      role: Role.ADMIN,
      isActive: true,
      tokenVersion: 0,
    },
    {
      id: 'user-1',
      email: 'user@example.com',
      role: Role.USER,
      isActive: true,
      tokenVersion: 0,
    },
  ];

  return {
    users,
    user: {
      findUnique: async ({ where }: { where: { id?: string } }) => {
        const found = users.find((user) => user.id === where.id);
        return found ? { ...found } : null;
      },
    },
  };
}

function signToken(user: StoredUser): string {
  return new JwtService({ secret: JWT_SECRET }).sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      app: 'TIQUE',
      tv: user.tokenVersion,
    },
    { algorithm: 'HS256' },
  );
}

describe('Exchange-rate sync requires ADMIN (AUTH-13, A3)', () => {
  let app: NestFastifyApplication | undefined;
  let prisma: ReturnType<typeof createFakePrisma>;
  let syncExecute: ReturnType<typeof vi.fn>;
  let getRatesExecute: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    prisma = createFakePrisma();
    syncExecute = vi.fn().mockResolvedValue(SYNC_RESULT);
    getRatesExecute = vi.fn().mockResolvedValue(RATES_RESULT);

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        AuthModule,
        ExchangeRatesModule,
      ],
    })
      .overrideProvider(ConfigService)
      .useValue({
        get: (key: string) =>
          key === 'JWT_SECRET'
            ? JWT_SECRET
            : key === 'LEON_JWT_SECRET'
              ? LEON_JWT_SECRET
              : undefined,
      })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(EXCHANGE_RATE_REPOSITORY)
      .useValue({ findAll: async () => [{ id: 'rate-1' }] })
      .overrideProvider(SyncOfficialRatesUseCase)
      .useValue({ execute: syncExecute })
      .overrideProvider(GetExchangeRatesUseCase)
      .useValue({ execute: getRatesExecute })
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(
      createFastifyAdapter(),
    );
    configureValidation(app);
    app.setGlobalPrefix('api/v1');
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('rejects POST /exchange-rates/sync without a token with 401 and does not sync', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/v1/exchange-rates/sync',
    });

    expect(res.statusCode).toBe(401);
    expect(syncExecute).not.toHaveBeenCalled();
  });

  it('rejects POST /exchange-rates/sync for a USER token with 403 and does not sync', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/v1/exchange-rates/sync',
      headers: { authorization: `Bearer ${signToken(prisma.users[1])}` },
    });

    expect(res.statusCode).toBe(403);
    expect(syncExecute).not.toHaveBeenCalled();
  });

  it('allows POST /exchange-rates/sync for an ADMIN token with 200', async () => {
    const res = await app!.inject({
      method: 'POST',
      url: '/api/v1/exchange-rates/sync',
      headers: { authorization: `Bearer ${signToken(prisma.users[0])}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(SYNC_RESULT);
    expect(syncExecute).toHaveBeenCalledTimes(1);
  });

  it('keeps GET /exchange-rates public and unchanged', async () => {
    const res = await app!.inject({
      method: 'GET',
      url: '/api/v1/exchange-rates',
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(RATES_RESULT);
  });
});
