import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import * as bcrypt from 'bcrypt';
import { Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AuthModule } from './auth.module';
import { AdminModule } from '../admin/admin.module';
import { LeonAuthModule } from '../leon/auth/leon-auth.module';
import { createFastifyAdapter } from '../common/http/fastify-adapter';
import { PrismaModule } from '../infrastructure/database/prisma/prisma.module';
import { configureValidation } from '../common/validation/configure-validation';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';

const JWT_SECRET = 't'.repeat(32);
const LEON_JWT_SECRET = 'l'.repeat(32);
const PASSWORD = 'correct-password';

const TIQUE_UNAUTHORIZED_BODY = {
  statusCode: 401,
  message: 'Credenciales inválidas.',
  error: 'Unauthorized',
};

const LEON_UNAUTHORIZED_BODY = {
  statusCode: 401,
  message: 'Invalid credentials',
  error: 'Unauthorized',
};

/** Unknown emails must still pay for a bcrypt comparison (cost 12 ≈ 200 ms). */
const MIN_UNKNOWN_LOGIN_MS = 100;

interface StoredUser {
  id: string;
  email: string;
  password: string;
  name: string | null;
  role: Role;
  isActive: boolean;
  tokenVersion: number;
  taxProfileEnabled: boolean;
  taxCountry: string;
  taxRuc: string | null;
  timezone: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface StoredLeonUser {
  id: string;
  email: string;
  password: string;
  name: string | null;
  role: string;
  isActive: boolean;
}

type Where = { id?: string; email?: string };

function createFakePrisma() {
  const users: StoredUser[] = [];
  const leonUsers: StoredLeonUser[] = [];

  const findIn = <T extends Where>(rows: T[], where: Where): T | undefined =>
    rows.find((row) =>
      where.id !== undefined ? row.id === where.id : row.email === where.email,
    );

  return {
    users,
    leonUsers,
    user: {
      findUnique: async ({ where }: { where: Where }) => {
        const found = findIn(users, where);
        return found ? { ...found } : null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date('2026-01-01T00:00:00.000Z');
        const created: StoredUser = {
          id:
            typeof data.id === 'string' ? data.id : `user-${users.length + 1}`,
          email: String(data.email),
          password: String(data.password),
          name: (data.name as string | null | undefined) ?? null,
          role: (data.role as Role | undefined) ?? Role.USER,
          isActive: (data.isActive as boolean | undefined) ?? true,
          tokenVersion: 0,
          taxProfileEnabled: false,
          taxCountry: 'PE',
          taxRuc: null,
          timezone: null,
          createdAt: now,
          updatedAt: now,
        };
        users.push(created);
        return { ...created };
      },
      update: async ({
        where,
        data,
      }: {
        where: Where;
        data: Record<string, unknown>;
      }) => {
        const found = findIn(users, where);
        if (!found) {
          throw new Error(`User ${String(where.id)} not found`);
        }
        Object.assign(found, data);
        return { ...found };
      },
    },
    leonUser: {
      findUnique: async ({ where }: { where: Where }) => {
        const found = findIn(leonUsers, where);
        return found ? { ...found } : null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const created: StoredLeonUser = {
          id:
            typeof data.id === 'string'
              ? data.id
              : `leon-${leonUsers.length + 1}`,
          email: String(data.email),
          password: String(data.password),
          name: (data.name as string | null | undefined) ?? null,
          role: typeof data.role === 'string' ? data.role : 'USER',
          isActive: (data.isActive as boolean | undefined) ?? true,
        };
        leonUsers.push(created);
        return { ...created };
      },
      update: async ({
        where,
        data,
      }: {
        where: Where;
        data: Record<string, unknown>;
      }) => {
        const found = findIn(leonUsers, where);
        if (!found) {
          throw new Error(`Leon user ${String(where.id)} not found`);
        }
        Object.assign(found, data);
        return { ...found };
      },
    },
  };
}

type FakePrisma = ReturnType<typeof createFakePrisma>;

async function bootApp(
  prisma: FakePrisma,
  modules: unknown[],
): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      PrismaModule,
      ...(modules as never[]),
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
    .compile();

  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter(),
  );
  configureValidation(app);
  app.setGlobalPrefix('api/v1');
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
  return app;
}

async function addUser(
  prisma: FakePrisma,
  overrides: Partial<StoredUser> = {},
): Promise<StoredUser> {
  const now = new Date('2026-01-01T00:00:00.000Z');
  const user: StoredUser = {
    id: overrides.id ?? `user-${prisma.users.length + 1}`,
    email: overrides.email ?? `user-${prisma.users.length + 1}@example.com`,
    password: overrides.password ?? (await bcrypt.hash(PASSWORD, 4)),
    name: overrides.name ?? 'Test User',
    role: overrides.role ?? Role.USER,
    isActive: overrides.isActive ?? true,
    tokenVersion: 0,
    taxProfileEnabled: false,
    taxCountry: 'PE',
    taxRuc: null,
    timezone: null,
    createdAt: now,
    updatedAt: now,
  };
  prisma.users.push(user);
  return user;
}

async function addLeonUser(
  prisma: FakePrisma,
  overrides: Partial<StoredLeonUser> = {},
): Promise<StoredLeonUser> {
  const user: StoredLeonUser = {
    id: overrides.id ?? `leon-${prisma.leonUsers.length + 1}`,
    email: overrides.email ?? `leon-${prisma.leonUsers.length + 1}@test.com`,
    password: overrides.password ?? (await bcrypt.hash(PASSWORD, 4)),
    name: overrides.name ?? 'Leon Player',
    role: overrides.role ?? 'USER',
    isActive: overrides.isActive ?? true,
  };
  prisma.leonUsers.push(user);
  return user;
}

function signTiqueToken(user: StoredUser): string {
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

describe('Login enumeration and timing (AUTH-6, A1)', () => {
  let app: NestFastifyApplication | undefined;
  let prisma: FakePrisma;

  beforeEach(() => {
    prisma = createFakePrisma();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('answers the same 401 body for unknown email, wrong password and inactive account on Tique login', async () => {
    await addUser(prisma, {
      id: 'active',
      email: 'active@example.com',
      isActive: true,
    });
    await addUser(prisma, {
      id: 'inactive',
      email: 'inactive@example.com',
      isActive: false,
    });
    app = await bootApp(prisma, [AuthModule, AdminModule]);

    const unknown = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'nobody@example.com', password: PASSWORD },
    });
    const wrongPassword = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'active@example.com', password: 'wrong-password' },
    });
    const inactive = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'inactive@example.com', password: PASSWORD },
    });

    for (const res of [unknown, wrongPassword, inactive]) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(TIQUE_UNAUTHORIZED_BODY);
    }
    expect(unknown.payload).toBe(wrongPassword.payload);
    expect(wrongPassword.payload).toBe(inactive.payload);
    expect(inactive.payload).not.toContain('desactivada');
    expect(prisma.users.map((user) => user.email)).toEqual([
      'active@example.com',
      'inactive@example.com',
    ]);
  });

  it('runs a bcrypt comparison for an unknown email on Tique login instead of returning at once', async () => {
    app = await bootApp(prisma, [AuthModule, AdminModule]);

    const startedAt = Date.now();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'nobody@example.com', password: PASSWORD },
    });
    const elapsedMs = Date.now() - startedAt;

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(TIQUE_UNAUTHORIZED_BODY);
    expect(elapsedMs).toBeGreaterThanOrEqual(MIN_UNKNOWN_LOGIN_MS);
  });

  it('answers the same 401 body for unknown email, wrong password and inactive account on Leon login', async () => {
    await addLeonUser(prisma, {
      id: 'leon-active',
      email: 'active@leon.test',
      isActive: true,
    });
    await addLeonUser(prisma, {
      id: 'leon-inactive',
      email: 'inactive@leon.test',
      isActive: false,
    });
    app = await bootApp(prisma, [LeonAuthModule]);

    const unknown = await app.inject({
      method: 'POST',
      url: '/api/v1/leon/auth/login',
      payload: { email: 'nobody@leon.test', password: PASSWORD },
    });
    const wrongPassword = await app.inject({
      method: 'POST',
      url: '/api/v1/leon/auth/login',
      payload: { email: 'active@leon.test', password: 'wrong-password' },
    });
    const inactive = await app.inject({
      method: 'POST',
      url: '/api/v1/leon/auth/login',
      payload: { email: 'inactive@leon.test', password: PASSWORD },
    });

    for (const res of [unknown, wrongPassword, inactive]) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual(LEON_UNAUTHORIZED_BODY);
    }
    expect(unknown.payload).toBe(wrongPassword.payload);
    expect(wrongPassword.payload).toBe(inactive.payload);
    expect(inactive.payload).not.toContain('deactivated');
  });

  it('runs a bcrypt comparison for an unknown email on Leon login instead of returning at once', async () => {
    app = await bootApp(prisma, [LeonAuthModule]);

    const startedAt = Date.now();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/leon/auth/login',
      payload: { email: 'nobody@leon.test', password: PASSWORD },
    });
    const elapsedMs = Date.now() - startedAt;

    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual(LEON_UNAUTHORIZED_BODY);
    expect(elapsedMs).toBeGreaterThanOrEqual(MIN_UNKNOWN_LOGIN_MS);
  });

  it('answers a generic 409 on register conflict without confirming the email and creates nothing', async () => {
    const admin = await addUser(prisma, {
      id: 'admin-1',
      email: 'admin@example.com',
      role: Role.ADMIN,
    });
    await addUser(prisma, {
      id: 'taken',
      email: 'taken@example.com',
    });
    app = await bootApp(prisma, [AuthModule, AdminModule]);
    const usersBefore = prisma.users.length;

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: { authorization: `Bearer ${signTiqueToken(admin)}` },
      payload: {
        email: 'taken@example.com',
        password: 'ClaveSegura123!',
        name: 'Taken',
      },
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      statusCode: 409,
      message: 'No se pudo completar el registro.',
      error: 'Conflict',
    });
    expect(res.payload).not.toContain('taken@example.com');
    expect(prisma.users.length).toBe(usersBefore);
  });
});
