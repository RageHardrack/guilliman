import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { Role } from '@prisma/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AdminModule } from './admin.module';
import { AuthModule } from '../auth/auth.module';
import { createFastifyAdapter } from '../common/http/fastify-adapter';
import { configureValidation } from '../common/validation/configure-validation';
import { PrismaService } from '../infrastructure/database/prisma/prisma.service';

const JWT_SECRET = 't'.repeat(32);
const LEON_JWT_SECRET = 'l'.repeat(32);

const REFUSED_MESSAGE =
  'No se puede eliminar el usuario porque tiene datos financieros asociados. Desactívalo para retirar el acceso.';

const FINANCIAL_RELATIONS = [
  'accounts',
  'transactions',
  'budgets',
  'loans',
  'savingsGoals',
  'subscriptions',
  'recurringIncomes',
  'categories',
  'transactionTemplates',
] as const;

type FinancialRelation = (typeof FINANCIAL_RELATIONS)[number];
type FinancialCounts = Record<FinancialRelation, number>;

function emptyCounts(): FinancialCounts {
  return {
    accounts: 0,
    transactions: 0,
    budgets: 0,
    loans: 0,
    savingsGoals: 0,
    subscriptions: 0,
    recurringIncomes: 0,
    categories: 0,
    transactionTemplates: 0,
  };
}

interface StoredUser {
  id: string;
  email: string;
  password: string;
  name: string;
  role: Role;
  isActive: boolean;
  tokenVersion: number;
}

function createFakePrisma() {
  const users: StoredUser[] = [
    {
      id: 'admin-1',
      email: 'admin@example.com',
      password: 'hashed',
      name: 'Admin',
      role: Role.ADMIN,
      isActive: true,
      tokenVersion: 0,
    },
    {
      id: 'user-2',
      email: 'target@example.com',
      password: 'hashed',
      name: 'Target',
      role: Role.USER,
      isActive: true,
      tokenVersion: 0,
    },
  ];
  const counts: Record<string, FinancialCounts> = {
    'user-2': emptyCounts(),
  };
  const deletedIds: string[] = [];

  return {
    users,
    counts,
    deletedIds,
    user: {
      findUnique: async ({ where }: { where: { id?: string } }) => {
        const found = users.find((user) => user.id === where.id);
        if (!found) {
          return null;
        }
        return { ...found, _count: counts[found.id] ?? emptyCounts() };
      },
      delete: async ({ where }: { where: { id: string } }) => {
        deletedIds.push(where.id);
        const index = users.findIndex((user) => user.id === where.id);
        if (index === -1) {
          throw new Error(`User ${where.id} not found`);
        }
        const [removed] = users.splice(index, 1);
        return { ...removed };
      },
    },
  };
}

type FakePrisma = ReturnType<typeof createFakePrisma>;

function adminToken(admin: StoredUser): string {
  return new JwtService({ secret: JWT_SECRET }).sign(
    {
      sub: admin.id,
      email: admin.email,
      role: admin.role,
      app: 'TIQUE',
      tv: admin.tokenVersion,
    },
    { algorithm: 'HS256' },
  );
}

describe('Admin hard delete refuses users with financial rows (DB-9, A5)', () => {
  let app: NestFastifyApplication | undefined;
  let prisma: FakePrisma;

  beforeEach(async () => {
    prisma = createFakePrisma();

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

  it.each(FINANCIAL_RELATIONS)(
    'answers 409 and deletes nothing when the user owns %s rows',
    async (relation) => {
      prisma.counts['user-2'][relation] = 1;

      const res = await app!.inject({
        method: 'DELETE',
        url: '/api/v1/admin/users/user-2',
        headers: { authorization: `Bearer ${adminToken(prisma.users[0])}` },
      });

      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({
        statusCode: 409,
        message: REFUSED_MESSAGE,
        error: 'Conflict',
      });
      expect(prisma.deletedIds).toEqual([]);
      expect(prisma.users.some((user) => user.id === 'user-2')).toBe(true);
    },
  );

  it('deletes a user with no financial rows', async () => {
    const res = await app!.inject({
      method: 'DELETE',
      url: '/api/v1/admin/users/user-2',
      headers: { authorization: `Bearer ${adminToken(prisma.users[0])}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      success: true,
      message: 'Usuario eliminado exitosamente.',
    });
    expect(prisma.deletedIds).toEqual(['user-2']);
    expect(prisma.users.some((user) => user.id === 'user-2')).toBe(false);
  });

  it('keeps the 404 for an unknown user and the 400 for self delete', async () => {
    const headers = {
      authorization: `Bearer ${adminToken(prisma.users[0])}`,
    };

    const missing = await app!.inject({
      method: 'DELETE',
      url: '/api/v1/admin/users/missing',
      headers,
    });
    const self = await app!.inject({
      method: 'DELETE',
      url: '/api/v1/admin/users/admin-1',
      headers,
    });

    expect(missing.statusCode).toBe(404);
    expect(self.statusCode).toBe(400);
    expect(prisma.deletedIds).toEqual([]);
  });
});
