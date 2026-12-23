import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import * as bcrypt from 'bcrypt';
import { Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AuthModule } from './auth.module';
import { AdminModule } from '../admin/admin.module';
import { createFastifyAdapter } from '../common/http/fastify-adapter';
import { configureValidation } from '../common/validation/configure-validation';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';

const JWT_SECRET = 't'.repeat(32);
const LEON_JWT_SECRET = 'l'.repeat(32);
const PASSWORD = 'correct-password';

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

type Where = { id?: string; email?: string };

function createFakePrisma() {
  const users: StoredUser[] = [];

  const findUser = (where: Where): StoredUser | undefined =>
    users.find((user) =>
      where.id !== undefined
        ? user.id === where.id
        : user.email === where.email,
    );

  const applyUpdate = (
    target: StoredUser,
    data: Record<string, unknown>,
  ): StoredUser => {
    for (const [key, value] of Object.entries(data)) {
      if (value && typeof value === 'object' && 'increment' in value) {
        const increment = Number(
          (value as { increment?: unknown }).increment ?? 0,
        );
        const current = Number(
          (target as unknown as Record<string, unknown>)[key] ?? 0,
        );
        (target as unknown as Record<string, unknown>)[key] =
          current + increment;
      } else {
        (target as unknown as Record<string, unknown>)[key] = value;
      }
    }
    return { ...target };
  };

  return {
    users,
    user: {
      findUnique: async ({ where }: { where: Where }) => {
        const found = findUser(where);
        return found ? { ...found } : null;
      },
      findMany: async () => users.map((user) => ({ ...user })),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const created: StoredUser = {
          id:
            typeof data.id === 'string' ? data.id : `user-${users.length + 1}`,
          email: String(data.email),
          password: String(data.password),
          name: (data.name as string | null | undefined) ?? null,
          role: (data.role as Role | undefined) ?? Role.USER,
          isActive: (data.isActive as boolean | undefined) ?? true,
          tokenVersion: (data.tokenVersion as number | undefined) ?? 0,
          taxProfileEnabled:
            (data.taxProfileEnabled as boolean | undefined) ?? false,
          taxCountry: (data.taxCountry as string | undefined) ?? 'PE',
          taxRuc: (data.taxRuc as string | null | undefined) ?? null,
          timezone: (data.timezone as string | null | undefined) ?? null,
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
        const found = findUser(where);
        if (!found) {
          throw new Error(`User ${String(where.id)} not found`);
        }
        return applyUpdate(found, data);
      },
    },
  };
}

type FakePrisma = ReturnType<typeof createFakePrisma>;

async function bootApp(prisma: FakePrisma): Promise<NestFastifyApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
      AuthModule,
      AdminModule,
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
    tokenVersion: overrides.tokenVersion ?? 0,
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

function signTiqueToken(
  user: StoredUser,
  overrides: Record<string, unknown> = {},
): string {
  return new JwtService({ secret: JWT_SECRET }).sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      app: 'TIQUE',
      tv: user.tokenVersion,
      ...overrides,
    },
    { algorithm: 'HS256' },
  );
}

function authorize(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}

describe('Auth session hardening over HTTP (S8, S9, S10)', () => {
  let app: NestFastifyApplication | undefined;
  let prisma: FakePrisma;

  beforeEach(async () => {
    prisma = createFakePrisma();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('issues Tique login tokens with app TIQUE, tv and the 7-day expiry', async () => {
    const user = await addUser(prisma);
    app = await bootApp(prisma);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: user.email, password: PASSWORD },
      headers: { 'content-type': 'application/json' },
    });

    expect(res.statusCode).toBe(201);
    const token = res.json().accessToken as string;
    const decoded = new JwtService({ secret: JWT_SECRET }).decode<{
      sub: string;
      email: string;
      role: Role;
      app: string;
      tv: number;
      iat: number;
      exp: number;
    }>(token);

    expect(decoded).toMatchObject({
      sub: user.id,
      email: user.email,
      role: Role.USER,
      app: 'TIQUE',
      tv: 0,
    });
    expect(decoded.exp - decoded.iat).toBe(7 * 24 * 60 * 60);
  });

  it('rejects a pre-hardening token with no app or tv claim with 401', async () => {
    const user = await addUser(prisma);
    app = await bootApp(prisma);
    const oldToken = new JwtService({ secret: JWT_SECRET }).sign(
      { sub: user.id, email: user.email, role: user.role },
      { algorithm: 'HS256' },
    );

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: authorize(oldToken),
    });

    expect(res.statusCode).toBe(401);
  });

  it('rejects the existing token of a deactivated user with 401', async () => {
    const user = await addUser(prisma);
    app = await bootApp(prisma);
    const token = signTiqueToken(user);
    user.isActive = false;

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: authorize(token),
    });

    expect(res.statusCode).toBe(401);
  });

  it('rejects a token whose tv does not match the stored tokenVersion with 401', async () => {
    const user = await addUser(prisma);
    app = await bootApp(prisma);
    const token = signTiqueToken(user, { tv: 0 });
    user.tokenVersion = 1;

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: authorize(token),
    });

    expect(res.statusCode).toBe(401);
  });

  it('reads the role from the database instead of the token', async () => {
    const user = await addUser(prisma, { role: Role.USER });
    app = await bootApp(prisma);
    const token = signTiqueToken(user, { role: Role.ADMIN });

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/users',
      headers: authorize(token),
    });

    expect(res.statusCode).toBe(403);
  });

  it('logs out with 204 and invalidates the same token afterwards', async () => {
    const user = await addUser(prisma);
    app = await bootApp(prisma);
    const token = signTiqueToken(user);

    const logout = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: authorize(token),
    });

    expect(logout.statusCode).toBe(204);
    expect(logout.payload).toBe('');
    expect(user.tokenVersion).toBe(1);

    const after = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: authorize(token),
    });

    expect(after.statusCode).toBe(401);
  });

  it('bumps tokenVersion on an admin password reset', async () => {
    const admin = await addUser(prisma, {
      id: 'admin-1',
      email: 'admin@example.com',
      role: Role.ADMIN,
    });
    const target = await addUser(prisma, {
      id: 'user-2',
      email: 'target@example.com',
    });
    app = await bootApp(prisma);

    const res = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/users/user-2/password',
      headers: authorize(signTiqueToken(admin)),
      payload: { password: 'newPassword123' },
    });

    expect(res.statusCode).toBe(200);
    expect(target.tokenVersion).toBe(1);
  });

  it('bumps tokenVersion when an admin deactivates a user, not on profile-only edits', async () => {
    const admin = await addUser(prisma, {
      id: 'admin-1',
      email: 'admin@example.com',
      role: Role.ADMIN,
    });
    const target = await addUser(prisma, {
      id: 'user-2',
      email: 'target@example.com',
    });
    app = await bootApp(prisma);

    const profileEdit = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/users/user-2',
      headers: authorize(signTiqueToken(admin)),
      payload: { name: 'Renamed' },
    });
    expect(profileEdit.statusCode).toBe(200);
    expect(target.tokenVersion).toBe(0);

    const deactivate = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/users/user-2',
      headers: authorize(signTiqueToken(admin)),
      payload: { isActive: false },
    });

    expect(deactivate.statusCode).toBe(200);
    expect(target.isActive).toBe(false);
    expect(target.tokenVersion).toBe(1);
  });

  it('bumps tokenVersion when an admin changes a user role', async () => {
    const admin = await addUser(prisma, {
      id: 'admin-1',
      email: 'admin@example.com',
      role: Role.ADMIN,
    });
    const target = await addUser(prisma, {
      id: 'user-2',
      email: 'target@example.com',
      role: Role.USER,
    });
    app = await bootApp(prisma);

    const sameRole = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/users/user-2',
      headers: authorize(signTiqueToken(admin)),
      payload: { role: Role.USER },
    });
    expect(sameRole.statusCode).toBe(200);
    expect(target.tokenVersion).toBe(0);

    const roleChange = await app.inject({
      method: 'PATCH',
      url: '/api/v1/admin/users/user-2',
      headers: authorize(signTiqueToken(admin)),
      payload: { role: Role.ADMIN },
    });

    expect(roleChange.statusCode).toBe(200);
    expect(target.role).toBe(Role.ADMIN);
    expect(target.tokenVersion).toBe(1);
  });

  it('refuses register without ADMIN with 403 and creates nothing', async () => {
    const user = await addUser(prisma);
    app = await bootApp(prisma);
    const usersBefore = prisma.users.length;

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: authorize(signTiqueToken(user)),
      payload: {
        email: 'new@example.com',
        password: 'newPassword123',
        name: 'New User',
      },
    });

    expect(res.statusCode).toBe(403);
    expect(prisma.users.length).toBe(usersBefore);
    expect(prisma.users.some((item) => item.email === 'new@example.com')).toBe(
      false,
    );
  });

  it('allows register with ADMIN and returns 201', async () => {
    const admin = await addUser(prisma, {
      role: Role.ADMIN,
      email: 'admin@example.com',
    });
    app = await bootApp(prisma);

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: authorize(signTiqueToken(admin)),
      payload: {
        email: 'new@example.com',
        password: 'newPassword123',
        name: 'New User',
      },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json().user).toMatchObject({
      email: 'new@example.com',
      role: Role.USER,
    });
    expect(prisma.users.some((item) => item.email === 'new@example.com')).toBe(
      true,
    );
  });

  it('rejects a Leon token on a Tique route with 401', async () => {
    const user = await addUser(prisma, { role: Role.ADMIN });
    app = await bootApp(prisma);
    const leonToken = new JwtService({ secret: LEON_JWT_SECRET }).sign(
      {
        sub: user.id,
        email: user.email,
        role: Role.ADMIN,
        app: 'LEON',
      },
      { algorithm: 'HS256' },
    );

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: authorize(leonToken),
    });

    expect(res.statusCode).toBe(401);
  });
});
