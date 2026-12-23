import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import * as bcrypt from 'bcrypt';
import { LeonRole, Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AuthModule } from '../../auth/auth.module';
import { AdminModule } from '../../admin/admin.module';
import { createFastifyAdapter } from '../http/fastify-adapter';
import { LeonAuthModule } from '../../leon/auth/leon-auth.module';
import { LeonAdminModule } from '../../leon/admin/leon-admin.module';
import { configureValidation } from '../validation/configure-validation';
import { PrismaModule } from '../../infrastructure/database/prisma/prisma.module';
import { PrismaService } from '../../infrastructure/database/prisma/prisma.service';

const JWT_SECRET = 't'.repeat(32);
const LEON_JWT_SECRET = 'l'.repeat(32);
const VALID_PASSWORD = 'ClaveSegura123!';
const SHORT_PASSWORD = 'oncechars11';
const TOO_SHORT_ES = 'La contraseña debe tener al menos 12 caracteres.';
const TOO_LONG_ES = 'La contraseña no puede superar los 72 bytes UTF-8.';
const TOO_SHORT_EN = 'Password must be at least 12 characters long.';
const TOO_LONG_EN = 'Password must not exceed 72 UTF-8 bytes.';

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
  const updateCalls: string[] = [];

  const findIn = <T extends Where>(rows: T[], where: Where): T | undefined =>
    rows.find((row) =>
      where.id !== undefined ? row.id === where.id : row.email === where.email,
    );

  const applyUpdate = (target: StoredUser, data: Record<string, unknown>) => {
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
    leonUsers,
    updateCalls,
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
        updateCalls.push(String(where.id ?? where.email));
        const found = findIn(users, where);
        if (!found) {
          throw new Error(`User ${String(where.id)} not found`);
        }
        return applyUpdate(found, data);
      },
    },
    leonUser: {
      findMany: async () => leonUsers.map((user) => ({ ...user })),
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
        updateCalls.push(String(where.id ?? where.email));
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
    password: overrides.password ?? (await bcrypt.hash(VALID_PASSWORD, 4)),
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

async function addLeonUser(
  prisma: FakePrisma,
  overrides: Partial<StoredLeonUser> = {},
): Promise<StoredLeonUser> {
  const user: StoredLeonUser = {
    id: overrides.id ?? `leon-${prisma.leonUsers.length + 1}`,
    email: overrides.email ?? `leon-${prisma.leonUsers.length + 1}@test.com`,
    password: overrides.password ?? (await bcrypt.hash(VALID_PASSWORD, 4)),
    name: overrides.name ?? 'Leon Player',
    role: overrides.role ?? 'USER',
    isActive: overrides.isActive ?? true,
  };
  prisma.leonUsers.push(user);
  return user;
}

function tiqueAdminToken(user: StoredUser): string {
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

function leonAdminToken(): string {
  return new JwtService({ secret: LEON_JWT_SECRET }).sign(
    {
      sub: 'leon-admin',
      email: 'admin@leon.test',
      role: LeonRole.ADMIN,
      app: 'LEON',
    },
    { algorithm: 'HS256' },
  );
}

function adminHeaders(admin: StoredUser): Record<string, string> {
  return { authorization: `Bearer ${tiqueAdminToken(admin)}` };
}

describe('Password policy and hashing over HTTP (AUTH-7, A2)', () => {
  let app: NestFastifyApplication | undefined;
  let prisma: FakePrisma;

  beforeEach(() => {
    prisma = createFakePrisma();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  describe('Tique register', () => {
    it('rejects passwords under 12 characters and over 72 UTF-8 bytes with 400 and the Spanish message, creating nothing', async () => {
      const admin = await addUser(prisma, {
        id: 'admin-1',
        email: 'admin@example.com',
        role: Role.ADMIN,
      });
      app = await bootApp(prisma, [AuthModule, AdminModule]);
      const usersBefore = prisma.users.length;

      const short = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        headers: adminHeaders(admin),
        payload: {
          email: 'new@example.com',
          password: SHORT_PASSWORD,
          name: 'New User',
        },
      });
      const tooLongAscii = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        headers: adminHeaders(admin),
        payload: {
          email: 'new@example.com',
          password: 'a'.repeat(73),
          name: 'New User',
        },
      });
      const tooLongMultibyte = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        headers: adminHeaders(admin),
        payload: {
          email: 'new@example.com',
          password: 'é'.repeat(37),
          name: 'New User',
        },
      });

      expect(short.statusCode).toBe(400);
      expect(short.json()).toEqual({
        statusCode: 400,
        message: TOO_SHORT_ES,
        error: 'Bad Request',
      });
      expect(tooLongAscii.statusCode).toBe(400);
      expect(tooLongAscii.json()).toEqual({
        statusCode: 400,
        message: TOO_LONG_ES,
        error: 'Bad Request',
      });
      expect(tooLongMultibyte.statusCode).toBe(400);
      expect(tooLongMultibyte.json()).toEqual({
        statusCode: 400,
        message: TOO_LONG_ES,
        error: 'Bad Request',
      });
      expect(prisma.users.length).toBe(usersBefore);
      expect(
        prisma.users.some((user) => user.email === 'new@example.com'),
      ).toBe(false);
    });

    it('accepts a 12-character password and a 72-byte password and stores cost-12 hashes', async () => {
      const admin = await addUser(prisma, {
        id: 'admin-1',
        email: 'admin@example.com',
        role: Role.ADMIN,
      });
      app = await bootApp(prisma, [AuthModule, AdminModule]);

      const twelveChars = 'abcdefghijkl';
      const boundary = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        headers: adminHeaders(admin),
        payload: {
          email: 'boundary@example.com',
          password: twelveChars,
          name: 'Boundary',
        },
      });
      const seventyTwoBytes = 'a'.repeat(72);
      const maxBytes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        headers: adminHeaders(admin),
        payload: {
          email: 'max@example.com',
          password: seventyTwoBytes,
          name: 'Max',
        },
      });

      expect(boundary.statusCode).toBe(201);
      expect(maxBytes.statusCode).toBe(201);

      const created = prisma.users.find(
        (user) => user.email === 'boundary@example.com',
      );
      const createdMax = prisma.users.find(
        (user) => user.email === 'max@example.com',
      );
      expect(created).toBeDefined();
      expect(createdMax).toBeDefined();
      expect(bcrypt.getRounds(created!.password)).toBe(12);
      expect(await bcrypt.compare(twelveChars, created!.password)).toBe(true);
      expect(bcrypt.getRounds(createdMax!.password)).toBe(12);
      expect(await bcrypt.compare(seventyTwoBytes, createdMax!.password)).toBe(
        true,
      );
    });
  });

  describe('Tique admin users', () => {
    it('rejects a short password on admin create with 400 and creates nothing', async () => {
      const admin = await addUser(prisma, {
        id: 'admin-1',
        email: 'admin@example.com',
        role: Role.ADMIN,
      });
      app = await bootApp(prisma, [AuthModule, AdminModule]);
      const usersBefore = prisma.users.length;

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/users',
        headers: adminHeaders(admin),
        payload: {
          email: 'created@example.com',
          password: SHORT_PASSWORD,
          name: 'Created',
        },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        statusCode: 400,
        message: TOO_SHORT_ES,
        error: 'Bad Request',
      });
      expect(prisma.users.length).toBe(usersBefore);
      expect(
        prisma.users.some((user) => user.email === 'created@example.com'),
      ).toBe(false);
    });

    it('hashes a new admin-created user with cost 12', async () => {
      const admin = await addUser(prisma, {
        id: 'admin-1',
        email: 'admin@example.com',
        role: Role.ADMIN,
      });
      app = await bootApp(prisma, [AuthModule, AdminModule]);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/admin/users',
        headers: adminHeaders(admin),
        payload: {
          email: 'created@example.com',
          password: VALID_PASSWORD,
          name: 'Created',
        },
      });

      expect(res.statusCode).toBe(201);
      const created = prisma.users.find(
        (user) => user.email === 'created@example.com',
      );
      expect(created).toBeDefined();
      expect(bcrypt.getRounds(created!.password)).toBe(12);
      expect(await bcrypt.compare(VALID_PASSWORD, created!.password)).toBe(
        true,
      );
    });

    it('rejects a short password on admin reset with 400 and leaves the stored hash and tokenVersion unchanged', async () => {
      const admin = await addUser(prisma, {
        id: 'admin-1',
        email: 'admin@example.com',
        role: Role.ADMIN,
      });
      const target = await addUser(prisma, {
        id: 'user-2',
        email: 'target@example.com',
        tokenVersion: 0,
      });
      const originalHash = target.password;
      app = await bootApp(prisma, [AuthModule, AdminModule]);

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/admin/users/user-2/password',
        headers: adminHeaders(admin),
        payload: { password: SHORT_PASSWORD },
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        statusCode: 400,
        message: TOO_SHORT_ES,
        error: 'Bad Request',
      });
      expect(target.password).toBe(originalHash);
      expect(target.tokenVersion).toBe(0);
    });

    it('stores a cost-12 hash and bumps tokenVersion on admin reset', async () => {
      const admin = await addUser(prisma, {
        id: 'admin-1',
        email: 'admin@example.com',
        role: Role.ADMIN,
      });
      const target = await addUser(prisma, {
        id: 'user-2',
        email: 'target@example.com',
        tokenVersion: 0,
      });
      app = await bootApp(prisma, [AuthModule, AdminModule]);

      const res = await app.inject({
        method: 'PATCH',
        url: '/api/v1/admin/users/user-2/password',
        headers: adminHeaders(admin),
        payload: { password: VALID_PASSWORD },
      });

      expect(res.statusCode).toBe(200);
      expect(bcrypt.getRounds(target.password)).toBe(12);
      expect(await bcrypt.compare(VALID_PASSWORD, target.password)).toBe(true);
      expect(target.tokenVersion).toBe(1);
    });
  });

  describe('Tique login rehash', () => {
    it('lets an existing short password log in and rehashes a legacy cost-10 hash to cost 12 without bumping tokenVersion', async () => {
      const legacyPassword = 'short';
      const legacyHash = await bcrypt.hash(legacyPassword, 10);
      const user = await addUser(prisma, {
        id: 'legacy',
        email: 'legacy@example.com',
        password: legacyHash,
      });
      app = await bootApp(prisma, [AuthModule, AdminModule]);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: user.email, password: legacyPassword },
      });

      expect(res.statusCode).toBe(201);
      expect(typeof res.json().accessToken).toBe('string');
      expect(user.password).not.toBe(legacyHash);
      expect(bcrypt.getRounds(user.password)).toBe(12);
      expect(await bcrypt.compare(legacyPassword, user.password)).toBe(true);
      expect(user.tokenVersion).toBe(0);
    });

    it('does not rewrite a password that already uses cost 12', async () => {
      const hash = await bcrypt.hash(VALID_PASSWORD, 12);
      const user = await addUser(prisma, {
        id: 'modern',
        email: 'modern@example.com',
        password: hash,
      });
      app = await bootApp(prisma, [AuthModule, AdminModule]);

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: user.email, password: VALID_PASSWORD },
      });

      expect(res.statusCode).toBe(201);
      expect(user.password).toBe(hash);
      expect(prisma.updateCalls).toEqual([]);
    });

    it('still logs in when the rehash save fails', async () => {
      const legacyPassword = 'short';
      const legacyHash = await bcrypt.hash(legacyPassword, 4);
      const user = await addUser(prisma, {
        id: 'legacy',
        email: 'legacy@example.com',
        password: legacyHash,
      });
      app = await bootApp(prisma, [AuthModule, AdminModule]);
      prisma.user.update = async () => {
        throw new Error('database unavailable');
      };

      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: user.email, password: legacyPassword },
      });

      expect(res.statusCode).toBe(201);
      expect(typeof res.json().accessToken).toBe('string');
      expect(user.password).toBe(legacyHash);
    });
  });

  describe('Leon admin users and login', () => {
    it('rejects short passwords on create and reset with 400 and the English message, changing nothing', async () => {
      const existing = await addLeonUser(prisma, {
        id: 'leon-target',
        email: 'target@leon.test',
      });
      const originalHash = existing.password;
      app = await bootApp(prisma, [LeonAuthModule, LeonAdminModule]);
      const headers = { authorization: `Bearer ${leonAdminToken()}` };
      const usersBefore = prisma.leonUsers.length;

      const create = await app.inject({
        method: 'POST',
        url: '/api/v1/leon/admin/users',
        headers,
        payload: { email: 'created@leon.test', password: SHORT_PASSWORD },
      });
      const reset = await app.inject({
        method: 'PATCH',
        url: '/api/v1/leon/admin/users/leon-target/password',
        headers,
        payload: { newPassword: SHORT_PASSWORD },
      });
      const tooLong = await app.inject({
        method: 'POST',
        url: '/api/v1/leon/admin/users',
        headers,
        payload: { email: 'created@leon.test', password: 'a'.repeat(73) },
      });

      expect(create.statusCode).toBe(400);
      expect(create.json()).toEqual({
        statusCode: 400,
        message: TOO_SHORT_EN,
        error: 'Bad Request',
      });
      expect(reset.statusCode).toBe(400);
      expect(reset.json()).toEqual({
        statusCode: 400,
        message: TOO_SHORT_EN,
        error: 'Bad Request',
      });
      expect(tooLong.json()).toEqual({
        statusCode: 400,
        message: TOO_LONG_EN,
        error: 'Bad Request',
      });
      expect(prisma.leonUsers.length).toBe(usersBefore);
      expect(existing.password).toBe(originalHash);
      expect(prisma.updateCalls).toEqual([]);
    });

    it('stores cost-12 hashes on Leon admin create and reset', async () => {
      const target = await addLeonUser(prisma, {
        id: 'leon-target',
        email: 'target@leon.test',
      });
      app = await bootApp(prisma, [LeonAuthModule, LeonAdminModule]);
      const headers = { authorization: `Bearer ${leonAdminToken()}` };

      const create = await app.inject({
        method: 'POST',
        url: '/api/v1/leon/admin/users',
        headers,
        payload: {
          email: 'created@leon.test',
          password: VALID_PASSWORD,
          name: 'Created',
        },
      });
      const reset = await app.inject({
        method: 'PATCH',
        url: '/api/v1/leon/admin/users/leon-target/password',
        headers,
        payload: { newPassword: VALID_PASSWORD },
      });

      expect(create.statusCode).toBe(201);
      expect(reset.statusCode).toBe(200);
      const created = prisma.leonUsers.find(
        (user) => user.email === 'created@leon.test',
      );
      expect(created).toBeDefined();
      expect(bcrypt.getRounds(created!.password)).toBe(12);
      expect(bcrypt.getRounds(target.password)).toBe(12);
      expect(await bcrypt.compare(VALID_PASSWORD, target.password)).toBe(true);
    });

    it('rehashes a legacy cost-10 Leon hash on successful login and leaves cost 12 untouched', async () => {
      const legacyPassword = 'short';
      const legacyHash = await bcrypt.hash(legacyPassword, 10);
      const legacy = await addLeonUser(prisma, {
        id: 'leon-legacy',
        email: 'legacy@leon.test',
        password: legacyHash,
      });
      const modernHash = await bcrypt.hash(VALID_PASSWORD, 12);
      const modern = await addLeonUser(prisma, {
        id: 'leon-modern',
        email: 'modern@leon.test',
        password: modernHash,
      });
      app = await bootApp(prisma, [LeonAuthModule, LeonAdminModule]);

      const legacyLogin = await app.inject({
        method: 'POST',
        url: '/api/v1/leon/auth/login',
        payload: { email: legacy.email, password: legacyPassword },
      });
      const modernLogin = await app.inject({
        method: 'POST',
        url: '/api/v1/leon/auth/login',
        payload: { email: modern.email, password: VALID_PASSWORD },
      });

      expect(legacyLogin.statusCode).toBe(200);
      expect(bcrypt.getRounds(legacy.password)).toBe(12);
      expect(await bcrypt.compare(legacyPassword, legacy.password)).toBe(true);
      expect(modernLogin.statusCode).toBe(200);
      expect(modern.password).toBe(modernHash);
    });
  });
});
